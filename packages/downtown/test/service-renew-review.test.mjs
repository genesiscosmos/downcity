/** renew 集成复核：入队意图、候选隔离、鉴权顺序、启动锁和未知写入终结。 */
import assert from "node:assert/strict";
import test from "node:test";
import { AIService, Downtown } from "../bin/index.js";
import { MODEL_PROTOCOL_VERSION } from "@downcity/type";
import { createSqliteDb } from "./sqlite-db.mjs";
import { fixture, model, gate, call, sse, chat_payload } from "./service-renew-fixture.mjs";

function stream_request(input, token) {
  return new Request("http://localhost/v1/ai/stream", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
}

test("AI captures full renew intent at invocation, before waiting behind an existing FIFO item", async () => {
  const f = await fixture({ relay: true }); const release = gate();
  try {
    const snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json();
    const blocker = f.ai.serialize_update(() => release.promise);
    const definition = { ...model(), name: "submitted", tags: ["submitted"], meta: { nested: { label: "submitted" } }, pricing: { currency: "USD", unit: "token", rates: { input: 1 } } };
    const input = { models: [definition], catalog: snapshot.catalog, expected_revision: snapshot.revision, model_stream: { idle_timeout_ms: 1234 } };
    const updated = f.ai.renew(input);
    definition.name = "mutated"; definition.tags.push("mutated"); definition.meta.nested.label = "mutated"; definition.pricing.rates.input = 99;
    input.models.push(model("late")); input.catalog.models[0].enabled = false; input.model_stream.idle_timeout_ms = 9999;
    input.expected_revision = 0;
    release.release(); await blocker; await updated;
    const [actual] = f.ai.listModels(); assert.equal(f.ai.listModels().length, 1); assert.equal(actual.name, "submitted");
    assert.deepEqual(actual.tags, ["submitted"]); assert.equal(actual.meta.nested.label, "submitted"); assert.equal(actual.pricing[0].rates.input, 1);
    assert.equal(f.ai.model_stream_policy.idle_timeout_ms, 1234);
    assert.equal((await (await f.fetch_action("relay/catalog", undefined, f.admin)).json()).catalog.models[0].enabled, true);
  } finally { release.release(); await f.downtown.dispose(); }
});

test("non-Relay prepares only the selected available media plan, never unmatched or unavailable fallback resolvers", async () => {
  const seen = [];
  const primary = model("m", "primary", { api_key: () => { seen.push("primary"); return "fixture"; } });
  const missing = model("missing", "missing", { env: { MISSING: "not configured" }, api_key: () => { throw new Error("must never run"); } });
  const unrelated = model("unrelated", "unrelated", { api_key: () => { throw new Error("unmatched must never run"); } });
  const selected = model("selected", "selected", { api_key: () => { seen.push("selected"); return "fixture"; } });
  let matches = 0;
  primary.fallback = [
    { match: () => false, model_id: "unrelated" },
    { match: () => true, model_id: "missing" },
    { match: () => { matches++; return true; }, model_id: "selected" },
  ];
  const f = await fixture({}, [primary, missing, unrelated, selected]);
  try {
    assert.match(await (await f.stream()).text(), /model_finish/); assert.deepEqual(seen, ["primary"]);
    const media_call = { ...call, messages: [{ role: "user", content: [{ type: "file", media_type: "image/png", source: { type: "url", url: "https://example.com/fixture.png" } }] }] };
    const response = await f.downtown.fetch(stream_request({ protocol_version: MODEL_PROTOCOL_VERSION, model_id: "m", call: media_call }, f.token));
    assert.equal(response.status, 200); assert.match(await response.text(), /model_finish/); assert.deepEqual(seen, ["primary", "selected"]); assert.equal(matches, 1);
  } finally { await f.downtown.dispose(); }
});

test("Relay excludes missing-env or failed registered credentials while an eligible OpenAI deployment still executes", async () => {
  let resolver_calls = 0; let remote_calls = 0;
  const definition = model("m", "registered", { env: { REGISTERED_KEY: "fixture" }, api_key: () => { resolver_calls++; throw new Error("unavailable credential"); } });
  const f = await fixture({ relay: true }, [definition]); const original_fetch = globalThis.fetch;
  const env = f.ai._env; const original_get = env.get.bind(env); let registered_key;
  env.get = (key) => key === "REGISTERED_KEY" ? registered_key : key === "REMOTE_KEY" ? "fixture-remote" : original_get(key);
  globalThis.fetch = async (url) => { assert.equal(url, "https://relay-fixture.example/v1/chat/completions"); remote_calls++; return sse(chat_payload); };
  try {
    const snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json();
    snapshot.catalog.channels.push({ id: "remote", adapter: "openai_chat_completions", enabled: true, base_url: "https://relay-fixture.example/v1", credential_env: "REMOTE_KEY" });
    snapshot.catalog.deployments.push({ id: "remote-m", model_id: "m", channel_id: "remote", upstream_model: "remote-m", enabled: true, priority: -1, weight: 1 });
    await f.ai.renew({ models: [definition], catalog: snapshot.catalog, expected_revision: snapshot.revision });
    assert.match(await (await f.stream()).text(), /model_finish/); assert.equal(resolver_calls, 0);
    registered_key = "fixture";
    assert.match(await (await f.stream()).text(), /model_finish/); assert.equal(resolver_calls, 1); assert.equal(remote_calls, 2);
  } finally { globalThis.fetch = original_fetch; await f.downtown.dispose(); }
});

test("HTTP authentication, restricted key permission and call validation precede host credential resolution", async () => {
  let resolutions = 0;
  const f = await fixture({ relay: true }, [model("m", "m", { api_key: () => { resolutions++; return "fixture"; } })]);
  const valid = { protocol_version: MODEL_PROTOCOL_VERSION, model_id: "m", call };
  try {
    assert.equal((await f.downtown.fetch(stream_request(valid))).status, 401);
    assert.equal((await f.downtown.fetch(stream_request(valid, "invalid-token"))).status, 401);
    const issued = await (await f.fetch_action("keys/create", { name: "restricted", allowed_models: ["other"] })).json();
    assert.equal((await f.downtown.fetch(stream_request(valid, issued.api_key))).status, 403);
    assert.equal((await f.downtown.fetch(stream_request({ ...valid, call: { messages: "bad" } }, f.token))).status, 422);
    const bad_openai = await f.fetch_action("chat/completions", { model: "m", messages: "bad" }); assert.equal(bad_openai.status, 422);
    const snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json(); snapshot.catalog.models[0].enabled = false;
    await f.ai.renew({ models: f.ai.listModels(), catalog: snapshot.catalog, expected_revision: snapshot.revision });
    assert.equal((await f.stream()).status, 404); assert.equal(resolutions, 0);
  } finally { await f.downtown.dispose(); }
});

test("AI rejects pre-ready renew and closes use/renew before schema, prepare and runtime initialization awaits", async () => {
  const ai = new AIService({ relay: true }).use(model());
  await assert.rejects(ai.renew({ models: [model()] }), /ready/);
  const database = createSqliteDb(":memory:"); const downtown = new Downtown({ database }); downtown.use(ai);
  const schema = gate(); const release_schema = gate(); const prepare = gate(); const release_prepare = gate(); const initialize = gate(); const release_initialize = gate();
  const original_schema = database.on_ensure_table.bind(database); let first = true;
  database.on_ensure_table = async (...args) => { if (first) { first = false; schema.release(); await release_schema.promise; } return original_schema(...args); };
  const original_prepare = ai.relay.prepare_database.bind(ai.relay); ai.relay.prepare_database = async (...args) => { prepare.release(); await release_prepare.promise; return original_prepare(...args); };
  const original_initialize = ai.relay.initialize.bind(ai.relay); ai.relay.initialize = async (...args) => { initialize.release(); await release_initialize.promise; return original_initialize(...args); };
  const ready = downtown.ready();
  const check_locked = async () => { assert.throws(() => ai.use(model("late")), /startup-only/); await assert.rejects(ai.renew({ models: [] }), /in progress/); };
  try {
    await schema.promise; await check_locked(); release_schema.release();
    await prepare.promise; await check_locked(); release_prepare.release();
    await initialize.promise; await check_locked(); release_initialize.release(); await ready;
    await ai.renew({ models: [model()] }); assert.deepEqual(ai.listModels().map((entry) => entry.id), ["m"]);
  } finally { release_schema.release(); release_prepare.release(); release_initialize.release(); await ready.catch(() => {}); await downtown.dispose(); }
});

test("invalid input does not mark CAS uncertain; catalog reads wait for the outstanding command to terminate", async () => {
  const f = await fixture({ relay: true }); const entered = gate(); const release = gate();
  try {
    const snapshot = await (await f.fetch_action("relay/catalog", undefined, f.admin)).json();
    await assert.rejects(f.ai.renew({ models: [model()], catalog: { ...snapshot.catalog, models: [] }, expected_revision: snapshot.revision }));
    assert.equal((await f.fetch_action("models")).status, 200);
    const table = f.ai.relay.catalog_store.table; const update = table.update.bind(table);
    table.update = async (input) => { entered.release(); await release.promise; await update(input); throw new Error("lost terminal acknowledgement"); };
    const pending = f.ai.renew({ models: [model()], catalog: snapshot.catalog, expected_revision: snapshot.revision }); const failed = assert.rejects(pending, /outcome is unknown/);
    await entered.promise;
    let read_started = false; const read_row = f.ai.relay.catalog_store.read_row.bind(f.ai.relay.catalog_store);
    f.ai.relay.catalog_store.read_row = () => { read_started = true; return read_row(); };
    const read = f.fetch_action("relay/catalog", undefined, f.admin);
    await Promise.resolve(); await Promise.resolve(); assert.equal(read_started, false);
    release.release(); await failed;
    assert.equal((await (await read).json()).revision, snapshot.revision + 1); assert.equal(read_started, true);
  } finally { release.release(); await f.downtown.dispose(); }
});

test("failed startup keeps registration and runtime renew closed", async () => {
  const ai = new AIService({ relay: true }).use(model());
  ai.relay.prepare_database = async () => { throw new Error("synthetic prepare failure"); };
  const downtown = new Downtown({ database: createSqliteDb(":memory:") }); downtown.use(ai);
  try {
    await assert.rejects(downtown.ready(), /synthetic prepare failure/);
    assert.throws(() => ai.use(model("late")), /startup-only/);
    await assert.rejects(ai.renew({ models: [model()] }), /initialization is in progress/);
  } finally { await downtown.dispose(); }
});
