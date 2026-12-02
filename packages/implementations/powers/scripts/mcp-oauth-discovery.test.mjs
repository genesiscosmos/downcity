/** MCP OAuth 离线回归：真实 SDK 发现、严格 issuer 与无副作用的失败边界。 */
import assert from "node:assert/strict";
import test from "node:test";
import { discover_mcp_oauth } from "../bin/mcp/auth/OAuthDiscovery.js";
import { McpOAuthProvider } from "../bin/mcp/auth/OAuthSession.js";

const endpoint = "https://resource.example/mcp";
const resource_url = "https://resource.example/.well-known/oauth-protected-resource/mcp";
const issuer = "https://login.example";
const authorization_url = `${issuer}/.well-known/oauth-authorization-server`;
const resource = { resource: endpoint, authorization_servers: [issuer] };
const metadata = { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, response_types_supported: ["code"] };
const json = value => Response.json(value);
const signal = () => new AbortController().signal;
const reset = () => new TypeError("secret URL, token and response must not escape", { cause: Object.assign(new Error("secret"), { code: "ECONNRESET" }) });

/** 使用只读内存响应，任何未声明请求立即使测试失败。 */
function fixture(routes) {
  const calls = [];
  return {
    calls,
    fetch_fn: async (input, init) => {
      const url = String(input);
      calls.push(url);
      assert.equal(init?.method ?? "GET", "GET");
      assert.ok(Object.hasOwn(routes, url), `Unexpected discovery request: ${url}`);
      return await routes[url]();
    },
  };
}

/** 验证只暴露本地原因，且没有底层文本、响应体、URL 或 cause。 */
function failure(reason_code, kind, http_status) {
  return error => {
    assert.equal(error.detail.reason_code, reason_code);
    assert.equal(error.detail.kind, kind);
    if (http_status !== undefined) assert.equal(error.detail.http_status, http_status);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.message + JSON.stringify(error), /secret|https:\/\//);
    return true;
  };
}

test("cross-origin issuer discovery and explicit challenge use SDK paths", async () => {
  for (const metadata_url of [undefined, new URL("https://resource.example/discovery?private=secret")]) {
    const url = metadata_url?.href ?? resource_url;
    const probe = fixture({ [url]: () => json(resource), [authorization_url]: () => json(metadata) });
    const result = await discover_mcp_oauth(endpoint, metadata_url, probe.fetch_fn, signal());
    assert.equal(result.authorizationServerUrl, issuer);
    assert.equal(result.authorizationServerMetadata.issuer, issuer);
    assert.deepEqual(probe.calls, [url, authorization_url]);
  }
});

for (const stage of ["resource_metadata", "authorization_server_metadata"]) {
  for (const scenario of [
    { name: "reset", response: reset, throws: true, code: "ECONNRESET", kind: "connection" },
    { name: "unknown TypeError", response: () => new TypeError("secret"), throws: true, code: "authorization", kind: "authorization" },
    { name: "timeout", response: () => new DOMException("secret", "TimeoutError"), throws: true, code: "timeout", kind: "timeout" },
    { name: "cancel", response: () => new DOMException("secret", "AbortError"), throws: true, code: "cancelled", kind: "cancelled" },
    { name: "503", response: () => new Response("secret", { status: 503 }), code: "connection", kind: "connection", status: 503 },
    { name: "403", response: () => new Response("secret", { status: 403 }), code: "authorization", kind: "authorization", status: 403 },
    { name: "429", response: () => new Response("secret", { status: 429 }), code: "connection", kind: "connection", status: 429 },
    { name: "bad JSON", response: () => new Response("secret"), code: "invalid_response", kind: "protocol" },
    { name: "bad schema", response: () => json({ private: "secret" }), code: "invalid_response", kind: "protocol" },
  ]) {
    test(`${stage}: ${scenario.name} stops without issuer/OIDC fallback`, async () => {
      const failing_url = stage === "resource_metadata" ? resource_url : authorization_url;
      const probe = fixture({ [resource_url]: () => json(resource), [failing_url]: () => {
        if (scenario.throws) throw scenario.response();
        return scenario.response();
      } });
      await assert.rejects(discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, signal()), failure(`${stage}_${scenario.code}`, scenario.kind, scenario.status));
      assert.deepEqual(probe.calls, stage === "resource_metadata" ? [resource_url] : [resource_url, authorization_url]);
    });
  }
}

test("404 permits resource root fallback and legacy origin only when absent", async () => {
  const root_url = "https://resource.example/.well-known/oauth-protected-resource";
  for (const missing of [false, true]) {
    const legacy_issuer = "https://resource.example/";
    const probe = fixture({
      [resource_url]: () => new Response(null, { status: 404 }),
      [root_url]: () => missing ? new Response(null, { status: 404 }) : json(resource),
      [authorization_url]: () => json(metadata),
      "https://resource.example/.well-known/oauth-authorization-server": () => json({ ...metadata, issuer: legacy_issuer }),
    });
    const result = await discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, signal());
    assert.equal(result.authorizationServerUrl, missing ? legacy_issuer : issuer);
    assert.equal(probe.calls.length, 3);
  }
});

test("a reset after path 404 must not inherit its status or trigger legacy fallback", async () => {
  const probe = fixture({
    [resource_url]: () => new Response(null, { status: 404 }),
    "https://resource.example/.well-known/oauth-protected-resource": () => { throw reset(); },
  });
  await assert.rejects(discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, signal()), failure("resource_metadata_ECONNRESET", "connection"));
  assert.equal(probe.calls.length, 2);
});

test("404 permits OIDC discovery; missing metadata differs from issuer mismatch", async () => {
  const oidc_url = `${issuer}/.well-known/openid-configuration`;
  const probe = fixture({
    [resource_url]: () => json(resource),
    [authorization_url]: () => new Response(null, { status: 404 }),
    [oidc_url]: () => new Response(null, { status: 404 }),
  });
  await assert.rejects(discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, signal()), failure("authorization_server_metadata_missing", "authorization"));
  assert.deepEqual(probe.calls, [resource_url, authorization_url, oidc_url]);
  const mismatch = fixture({ [resource_url]: () => json(resource), [authorization_url]: () => json({ ...metadata, issuer: "https://other.example" }) });
  await assert.rejects(discover_mcp_oauth(endpoint, undefined, mismatch.fetch_fn, signal()), failure("issuer_metadata_mismatch", "authorization"));
});

test("valid OIDC fallback preserves the selected issuer", async () => {
  const oidc_url = `${issuer}/.well-known/openid-configuration`;
  const probe = fixture({
    [resource_url]: () => json(resource),
    [authorization_url]: () => new Response(null, { status: 404 }),
    [oidc_url]: () => json({ ...metadata, jwks_uri: `${issuer}/jwks`, subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] }),
  });
  const result = await discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, signal());
  assert.equal(result.authorizationServerUrl, issuer);
  assert.deepEqual(probe.calls, [resource_url, authorization_url, oidc_url]);
});

test("signal cancellation retains resource discovery stage and never accesses authorization server", async () => {
  const controller = new AbortController();
  const probe = fixture({ [resource_url]: () => { controller.abort("secret"); throw reset(); } });
  await assert.rejects(discover_mcp_oauth(endpoint, undefined, probe.fetch_fn, controller.signal), failure("resource_metadata_cancelled", "cancelled"));
  assert.deepEqual(probe.calls, [resource_url]);
});

test("both provider entry points choose the same issuer before accessing storage", async t => {
  for (const force_login of [false, true]) {
    const storage_keys = [];
    const probe = fixture({
      [endpoint]: () => new Response(null, { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${resource_url}"` } }),
      [resource_url]: () => json(resource), [authorization_url]: () => json(metadata),
    });
    const provider = new McpOAuthProvider({
      server_id: "offline-test", endpoint, config: {}, force_login,
      storage: {
        load: key => { storage_keys.push(JSON.parse(key)); throw new Error("offline stop before any credential mutation"); },
        save: () => assert.fail("must not save"), remove: () => assert.fail("must not remove"),
      },
      open_external: () => assert.fail("must not open browser"), on_state: () => {},
    });
    t.mock.method(globalThis, "fetch", probe.fetch_fn);
    try {
      await assert.rejects(provider.fetch(endpoint));
      assert.deepEqual(storage_keys, [["offline-test", endpoint, issuer]]);
      assert.deepEqual(probe.calls, force_login ? [resource_url, authorization_url] : [endpoint, resource_url, authorization_url]);
    } finally {
      provider.close();
      t.mock.restoreAll();
    }
  }
});

test("force-login and 401 entry points stop before credential access, registration or browser", async t => {
  for (const force_login of [false, true]) {
    let storage_calls = 0;
    let browser_calls = 0;
    const calls = [];
    const states = [];
    const provider = new McpOAuthProvider({
      server_id: "offline-test", endpoint, config: {}, force_login,
      storage: { load: () => { storage_calls++; }, save: () => { storage_calls++; }, remove: () => { storage_calls++; } },
      open_external: () => { browser_calls++; }, on_state: value => states.push(value),
    });
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const url = String(input);
      calls.push(url);
      assert.equal(init?.method ?? "GET", "GET");
      if (url === endpoint && !force_login) return new Response(null, { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${resource_url}"` } });
      assert.equal(url, resource_url);
      throw reset();
    });
    try {
      await assert.rejects(provider.fetch(endpoint), failure("resource_metadata_ECONNRESET", "connection"));
      assert.deepEqual(calls, force_login ? [resource_url] : [endpoint, resource_url]);
      assert.equal(storage_calls, 0);
      assert.equal(browser_calls, 0);
      assert.deepEqual(states, ["expired"]);
    } finally {
      provider.close();
      t.mock.restoreAll();
    }
  }
});
