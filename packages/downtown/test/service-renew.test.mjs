/** Service renew 一致性验收；SQLite 内存库、注入 fetch、确定性异步闸门，无真实上游。 */
import assert from "node:assert/strict";
import test from "node:test";
import { AIService, ResponseChannel, AnthropicChannel, CompletionsChannel, Service, DowntownModel, EnvService } from "../bin/index.js";
import { MODEL_PROTOCOL_VERSION } from "@downcity/type";
import { createSqliteDb } from "./sqlite-db.mjs";
import { create_test_downtown, create_test_admin_session } from "./admin-fixture.mjs";

import { call, frame, response_payload, anthropic_payload, chat_payload, sse, gate, model, fixture, add_registered } from "./service-renew-fixture.mjs";

test("Service renew is FIFO, failure preserves state and later updates continue; no-config services reject", async () => {
  class Policy extends Service {
    value = 1;
    async on_renew(next) { if (next.wait) await next.wait; if (next.fail) throw new Error("invalid"); return () => { this.value = next.value; }; }
  }
  const service = new Policy({ id: "policy" }); const blocker = gate();
  const first = service.renew({ value: 2, wait: blocker.promise });
  const failed = service.renew({ fail: true }); const third = service.renew({ value: 3 });
  const rejection = assert.rejects(failed, /invalid/);
  assert.equal(service.value, 1); blocker.release(); await first; await rejection; await third;
  assert.equal(service.value, 3);
  await assert.rejects(new EnvService().renew({}), /does not support renew/);
});

test("ready renew adds Responses and Anthropic; discovery and actual execution use new definitions", async () => {
  const f = await fixture();
  try {
    const seen = [];
    const response = new ResponseChannel({ id: "responses", api_key: "response-fixture", fetch: async (url, init) => { seen.push([url, JSON.parse(init.body).model]); return sse(response_payload); } }).model({ id: "r", name: "Responses", upstream_model: "up-r" });
    const anthropic = new AnthropicChannel({ id: "anthropic", api_key: "anthropic-fixture", fetch: async (url, init) => { seen.push([url, JSON.parse(init.body).model]); return sse(anthropic_payload); } }).model({ id: "a", name: "Anthropic", upstream_model: "up-a" });
    await f.ai.renew({ models: [model(), response, anthropic] });
    assert.throws(() => f.ai.use(model("extra")), /startup-only/);
    const listed = await (await f.fetch_action("models")).json(); assert.deepEqual(listed.items.map((item) => item.id), ["m", "r", "a"]);
    if (f.ai.relay) assert.equal((await (await f.fetch_action("relay/health", undefined, f.admin)).json()).items.length, 3);
    for (const id of ["r", "a"]) { const result = await f.stream(id); assert.equal(result.status, 200); assert.match(await result.text(), /model_finish/); }
    assert.deepEqual(seen, [["https://api.openai.com/v1/responses", "up-r"], ["https://api.anthropic.com/v1/messages", "up-a"]]);
    assert.equal((await f.fetch_action("renew", { models: [] })).status, 404);
    assert.equal((await f.fetch_action("configure_models", {})).status, 404);
  } finally { await f.downtown.dispose(); }
});

test("same id replacement and delete keep old tool stream alive; old CityModel and resolve handles cannot bypass", async () => {
  const end = gate(); const opened = gate(); const seen = [];
  const old = model("m", "old", { fetch: async (_url, init) => {
    seen.push(JSON.parse(init.body).model); opened.release();
    return sse(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: "tool-id", type: "function", function: { name: "lookup", arguments: '{"q":' } }] } }] })));
      end.promise.then(() => { controller.enqueue(new TextEncoder().encode(frame({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"old"}' } }] }, finish_reason: "tool_calls" }] }) + 'data: [DONE]\n\n')); controller.close(); });
    } }));
  } });
  const f = await fixture({}, [old]);
  try {
    const handle = new DowntownModel({ descriptor: AIService.listModels(f.ai, { env: () => "ok", identity: "user" })[0], request_stream: (request, signal) => f.downtown.fetch(new Request("http://localhost/v1/ai/stream", { method: "POST", signal, headers: { authorization: `Bearer ${f.token}`, "content-type": "application/json" }, body: JSON.stringify(request) })) });
    const old_resolve = f.ai.resolve({ model: "m", mode: "language_model" });
    const response = await f.stream(); await opened.promise;
    await f.ai.renew({ models: [model("m", "new", { fetch: async (_url, init) => { seen.push(JSON.parse(init.body).model); return sse(chat_payload); } })] });
    assert.match(await (await f.stream()).text(), /model_finish/);
    await f.ai.renew({ models: [] }); end.release();
    const text = await response.text(); assert.match(text, /tool_call_finish/); assert.match(text, /old/); assert.match(text, /model_finish/);
    await assert.rejects(handle.stream(call), /unsupported content type/);
    await assert.rejects(old_resolve.action({ input: { call }, env: () => undefined, locals: {}, db: {} }), /Unknown model/);
    assert.deepEqual(seen, ["old", "new"]);
  } finally { end.release(); await f.downtown.dispose(); }
});

test("credentials and declared environment bind before hooks; renew waits only for bounded preparation, not the stream", async () => {
  const resolver_entered = gate(); const resolver_release = gate(); const hook_entered = gate(); const hook_release = gate();
  let key = "old-env"; const observed = []; let resolutions = 0;
  const definition = model("m", "old", { env: { KEY: "fixture key" }, api_key: async (input) => { resolutions++; resolver_entered.release(); await resolver_release.promise; return input.env("KEY"); }, fetch: async (_url, init) => { observed.push(new Headers(init.headers).get("authorization")); return sse(chat_payload); } });
  const f = await fixture({}, [definition]); f.ai._listActionDefs().find((item) => item.action.id === "stream").action.before(async () => { hook_entered.release(); await hook_release.promise; });
  const env = f.ai._env; const original_get = env.get.bind(env); env.get = (name) => name === "KEY" ? key : original_get(name);
  try {
    const request = f.stream(); await resolver_entered.promise;
    const renewed = f.ai.renew({ models: [model("m", "new")] }); key = "new-env"; resolver_release.release();
    await renewed; await hook_entered.promise; hook_release.release(); assert.match(await (await request).text(), /model_finish/);
    assert.equal(resolutions, 1); assert.deepEqual(observed, ["Bearer old-env"]);
  } finally { resolver_release.release(); hook_release.release(); await f.downtown.dispose(); }
});

test("invalid full model set is atomic; unknown startup fields and broken fallback fail without partial registration", async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.ai.renew({ models: [model("new"), { ...model("bad"), context_window: -1 }] }), /context_window/);
    assert.deepEqual(f.ai.listModels().map((item) => item.id), ["m"]);
    assert.throws(() => new AIService().use(model("first"), { ...model("bad"), context_window: -1 }), /context_window/);
    const ai = new AIService(); assert.throws(() => ai.use(model("first"), { ...model("bad"), context_window: -1 })); assert.equal(ai.listModels().length, 0);
    await assert.rejects(f.ai.renew({ models: [model()], relay: true }), /accepts only/);
    await assert.rejects(f.ai.renew({ models: [{ ...model(), fallback: [{ model_id: "missing", match: () => true }] }] }), /fallback/);
    await assert.rejects(f.ai.renew({ models: [{ ...model(), enabled: false }] }), /Unknown model/);
  } finally { await f.downtown.dispose(); }
});

test("Relay jointly commits catalog and models, fences models-only updates and serializes admin races", async () => {
  const f = await fixture({ relay: true });
  try {
    let snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json(); const initial_revision = snapshot.revision;
    const replacement = model("m", "new");
    await assert.rejects(f.ai.renew({ models: [replacement] }), /Registered deployment/);
    assert.equal(f.ai.listModels()[0].upstream_model, "old");
    const invalid_catalog = structuredClone(snapshot.catalog); invalid_catalog.models[0].template_model_id = "missing";
    await assert.rejects(f.ai.renew({ models: [replacement], catalog: invalid_catalog, expected_revision: snapshot.revision }), /Invalid model template/);
    assert.equal((await (await f.fetch_action("relay/catalog", undefined, f.admin)).json()).revision, initial_revision);
    assert.equal(f.ai.listModels()[0].upstream_model, "old");
    snapshot.catalog.deployments[0].upstream_model = "new";
    const response = new ResponseChannel({ id: "response", api_key: "fixture", fetch: async () => sse(response_payload) }).model({ id: "r", name: "R", upstream_model: "new-r" });
    const anthropic = new AnthropicChannel({ id: "anthropic", api_key: "fixture", fetch: async () => sse(anthropic_payload) }).model({ id: "a", name: "A", upstream_model: "new-a" });
    add_registered(snapshot.catalog, response); add_registered(snapshot.catalog, anthropic);
    await f.ai.renew({ models: [replacement, response, anthropic], catalog: snapshot.catalog, expected_revision: snapshot.revision });
    const metadata = await (await f.fetch_action("relay/metadata", undefined, f.admin)).json(); assert.deepEqual(metadata.templates.map((item) => item.id), ["m", "r", "a"]);
    const listed = await (await f.fetch_action("models")).json(); assert.deepEqual(listed.items.map((item) => item.id), ["m", "r", "a"]);
    if (f.ai.relay) assert.equal((await (await f.fetch_action("relay/health", undefined, f.admin)).json()).items.length, 3);
    for (const id of ["r", "a"]) assert.match(await (await f.stream(id)).text(), /model_finish/);
    await assert.rejects(f.ai.renew({ models: [replacement, response, anthropic], catalog: snapshot.catalog, expected_revision: initial_revision }), /changed/);
    snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json();
    await f.ai.renew({ models: [replacement, response, anthropic] });
    assert.equal((await f.fetch_action("relay/configure", { catalog: snapshot.catalog, revision: snapshot.revision }, f.admin)).status, 409);
    const old_handle = f.ai.resolve({ model: "m", mode: "language_model" });
    snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json(); snapshot.catalog.models[0].enabled = false;
    const admin_update = f.fetch_action("relay/configure", { catalog: snapshot.catalog, revision: snapshot.revision }, f.admin);
    const update = f.ai.renew({ models: [replacement, response, anthropic] }); await update;
    assert.ok([200, 409].includes((await admin_update).status));
    snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json(); snapshot.catalog.models[0].enabled = false;
    await f.ai.renew({ models: [replacement, response, anthropic], catalog: snapshot.catalog, expected_revision: snapshot.revision });
    await assert.rejects(old_handle.action({ input: { call }, env: () => "fixture", locals: {}, db: {} }), /unavailable/);
    assert.equal((await f.fetch_action("relay/configure", { catalog: snapshot.catalog, revision: snapshot.revision })).status, 403);
  } finally { await f.downtown.dispose(); }
});

test("Relay unknown CAS outcome pauses new bindings until explicit host reconciliation; never automatically retries", async () => {
  const f = await fixture({ relay: true });
  try {
    const snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json();
    const table = f.ai.relay.catalog_store.table; const original = table.update.bind(table); let calls = 0;
    table.update = async (input) => { calls++; await original(input); throw new Error("synthetic lost acknowledgement"); };
    await assert.rejects(f.ai.renew({ models: [model()], catalog: snapshot.catalog, expected_revision: snapshot.revision }), /outcome is unknown/);
    assert.equal(calls, 1); assert.equal((await f.fetch_action("models")).status, 503);
    const persisted = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json(); assert.equal(persisted.revision, snapshot.revision + 1);
    table.update = original;
    await assert.rejects(f.ai.renew({ models: [model()], catalog: persisted.catalog, expected_revision: snapshot.revision }), /changed/);
    assert.equal((await f.fetch_action("models")).status, 503);
    await f.ai.renew({ models: [model()], catalog: persisted.catalog, expected_revision: persisted.revision });
    assert.equal((await f.fetch_action("models")).status, 200); assert.equal(calls, 1);
  } finally { await f.downtown.dispose(); }
});

test("credential cancellation releases the preparation queue; subsequent renew succeeds", async () => {
  const entered = gate(); const never = new Promise(() => {}); let resolver_signal;
  const f = await fixture({}, [model("m", "old", { api_key: async (input) => { resolver_signal = input.abort_signal; entered.release(); await never; return "unreachable"; } })]);
  try {
    const controller = new AbortController();
    const context = { input: { protocol_version: MODEL_PROTOCOL_VERSION, model_id: "m", call }, action: { id: "stream" }, env: () => undefined, abort_signal: controller.signal, locals: {}, db: {} };
    const preparation = f.ai._bind_operation(context); const rejected = assert.rejects(preparation, /cancelled or timed out/);
    await entered.promise; const renew = f.ai.renew({ models: [model("m", "new")] }); controller.abort();
    await rejected; await renew; assert.equal(resolver_signal.aborted, true); assert.equal(f.ai.listModels()[0].upstream_model, "new");
  } finally { await f.downtown.dispose(); }
});

test("old partial-usage stream remains cancellable after renew and delete; later calls use current registry", async () => {
  const first_read = gate(); const cancelled = gate(); let upstream_signal;
  const definition = { id: "m", name: "M", channel_id: "fixture", upstream_model: "old", runtime: { actions: {}, stream: async (ctx) => {
    upstream_signal = ctx.abort_signal;
    const events = [ { type: "model_start", request_id: "partial-renew", model_id: "m" },
      { type: "model_usage", usage: { input_tokens: 9 } } ];
    return { stream: new ReadableStream({ pull(controller) {
      const event = events.shift(); if (event) { controller.enqueue(event); if (event.type === "model_usage") first_read.release(); }
      else return new Promise(() => {});
    }, cancel() { cancelled.release(); } }, { highWaterMark: 0 }) };
  } } };
  const f = await fixture({}, [definition]);
  try {
    const result = await f.stream(); const reader = result.body.getReader();
    await reader.read(); await reader.read(); await first_read.promise;
    await f.ai.renew({ models: [model("m", "new")] }); await f.ai.renew({ models: [] });
    await reader.cancel(); await cancelled.promise; assert.equal(upstream_signal.aborted, true);
    assert.equal((await f.stream()).status, 422);
    const usages = await f.ai._tables.usage_records.select({ model_id: "m" });
    const usage = usages.find((row) => row.uncached_input_tokens === 9);
    assert.ok(usage); assert.equal(usage.metering_status, "unavailable"); assert.equal(usage.output_tokens, null);
  } finally { await f.downtown.dispose(); }
});

test("Queue and direct Action entry bind one policy before async hooks; updates do not rerun initialization", async () => {
  class Policy extends Service {
    config = Object.freeze({ value: 1 }); initializations = 0;
    constructor() { super({ id: "renew-queue" }); this.action("read", (ctx) => this.operation_config(ctx, this.config)); }
    on_bind_operation(ctx) { this.operation_config(ctx, this.config); }
    on_init() { this.initializations++; }
    on_renew(next) { const config = Object.freeze({ ...next }); return () => { this.config = config; }; }
  }
  const database = createSqliteDb(":memory:"); const downtown = create_test_downtown({ database }); const service = new Policy(); downtown.use(service); await downtown.health();
  try {
    const entered = gate(); const release = gate(); service.hook.before(async () => { entered.release(); await release.promise; });
    const queued = downtown.queue.call({ service: service.id, action: "read", input: {} }); await entered.promise;
    await service.renew({ value: 2 }); release.release(); assert.deepEqual(await queued, { value: 1 });
    const action = service._listActionDefs()[0].action;
    assert.deepEqual(await action.run({ input: {}, env: () => undefined, locals: {}, db: {} }), { value: 2 });
    assert.equal(service.initializations, 1); assert.equal(downtown.get_service(service.id), service);
  } finally { await downtown.dispose(); }
});
