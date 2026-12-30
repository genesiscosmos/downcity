/** 真实工程编译、安装、订阅和 Worker；仅用内存替身提供报价，不接触外部服务。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import https from "node:https";
import { Resolver } from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { session_call_context } from "@downcity/type";
import { Agent, City, LocalStorageProvider, Workspace } from "../bin/index.js";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";
import { ProjectNetwork } from "../bin/block/projects/ProjectNetwork.js";
import { project, inputs, samples, subscription } from "../examples/stock.mjs";

async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await wait(30);
  }
  assert.fail(String(check));
}

test("行情工程：预览不联网，固定版本查询、共享连接、过滤、去重与释放", async t => {
  const root = await mkdtemp(join(tmpdir(), "stock-project-"));
  const sockets = [], frames = [], calls = [], queries = [];
  const quote = samples["http.quote"];
  t.mock.method(ProjectNetwork.prototype, "get", async (target, block, version, input) => {
    queries.push({ target, block, version, input });
    return quote;
  });
  t.mock.method(ProjectNetwork.prototype, "connect", async target => {
    const socket = Object.assign(new EventEmitter(), {
      target, closed: false,
      terminate() { this.closed = true; },
      send(text) { frames.push(JSON.parse(text)); },
      receive(row) { this.emit("message", Buffer.from(JSON.stringify(row)), false); },
    });
    sockets.push(socket);
    setImmediate(() => socket.emit("open"));
    return socket;
  });
  const agents = ["ada", "bob"].map(id => new Agent({ id, model: new MockModelClient({ id: "mock",
    generate: async () => { calls.push(id); return { text: "ok" }; } }) }));
  const workspace = new Workspace({ id: "demo", path: root });
  const city = new City({ downtown: fixture_downtown(), name: "demo", agents, workspaces: [workspace], storage: new LocalStorageProvider(root) });
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.start();
  for (const url of ["http://market.example.com/quote", "https://127.0.0.1/quote", "https://market.example.com/quote?secret=value"]) {
    const files = { "index.ts": project.files["index.ts"].replace("https://market.example.com/quote", url) };
    await assert.rejects(city.blocks.preview({ project: { ...project, files }, inputs, samples }), /fixed public TLS/);
  }
  const preview = await city.blocks.preview({ project, inputs, samples });
  const { version } = preview;
  assert.equal(preview.outputs.quote.data.cents, 19000);
  const [first, crossing] = preview.events.quote_changed.events;
  assert.equal(first.fields.has_previous, false);
  assert.equal(crossing.id, quote.id);
  assert.equal(crossing.fields.previous_bps, 480);
  await city.blocks.install({ project, approved_version: version });
  assert.equal(queries.length + sockets.length, 0);
  const session = await agents[0].sessions.create({ workspace });
  const result = await city.host.block_runtime.run_action({ block: "stock", action: "quote", payload: inputs.quote,
    site: { agent_id: "ada", workspace, session_id: session.id, ...session_call_context(session), turn_id: "turn" } });
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.cents, 19000);
  assert.deepEqual(queries, [{ target: preview.http.quote, block: "stock", version, input: inputs.quote }]);
  await assert.rejects(agents[0].subscriptions.add(subscription("wrong"), "demo"), /hook_watch_input_invalid/);
  const installed = await Promise.all(agents.map(agent => agent.subscriptions.add(subscription(version), "demo")));
  await until(() => frames.length === 1);
  assert.deepEqual(frames[0], { type: "subscribe", symbol: "AAPL" });
  assert.equal(sockets.length, 1);
  const [socket] = sockets;
  assert.deepEqual(socket.target, preview.events.quote_changed.websocket);
  socket.receive({ ...quote, id: "other", symbol: "MSFT" });
  socket.receive({ ...quote, id: "quiet", seq: 1, drop_bps: 480 });
  socket.receive(quote);
  socket.receive(quote);
  socket.receive({ ...quote, id: "late", seq: 1, drop_bps: 470 });
  socket.receive({ ...quote, id: "deeper", seq: 3, drop_bps: 540 });
  socket.receive({ ...quote, id: "last", seq: 4, drop_bps: 490 });
  const done = async (i, count) => {
    const { runs } = await agents[i].subscriptions.get("apple_alert");
    return runs.length === count && runs.every(run => run.status === "done");
  };
  await until(async () => await done(0, 4) && await done(1, 4));
  assert.deepEqual(calls.sort(), ["ada", "bob"]);
  await agents[0].subscriptions.pause("apple_alert", installed[0].version);
  assert.equal(socket.closed, false);
  socket.receive({ ...quote, id: "again", seq: 5, drop_bps: 520 });
  socket.receive({ ...quote, id: "below", seq: 6, drop_bps: 470 });
  await until(() => done(1, 6));
  assert.deepEqual(calls.sort(), ["ada", "bob", "bob"]);
  socket.emit("close");
  await until(() => frames.length === 2);
  sockets[1].receive({ ...quote, id: "second", seq: 7 });
  sockets[1].receive({ ...quote, id: "back", seq: 8, drop_bps: 480 });
  sockets[1].receive({ ...quote, id: "gap", seq: 10 });
  sockets[1].receive({ ...quote, id: "end", seq: 11, drop_bps: 470 });
  sockets[1].receive({ ...quote, id: "tomorrow", seq: 12, day: "2026-01-05" });
  await until(() => done(1, 11));
  assert.deepEqual(calls.sort(), ["ada", "bob", "bob"]);
  await agents[1].subscriptions.remove("apple_alert", installed[1].version);
  await until(() => sockets.every(item => item.closed));
  await agents[1].subscriptions.add(subscription(version), "demo");
  await until(() => frames.length === 3);
  const files = { "index.ts": project.files["index.ts"].replace("/quotes\"", "/next\"") };
  const next = { ...project, files };
  const update = await city.blocks.preview({ project: next, inputs, samples });
  assert.notEqual(update.version, version);
  const change = { project: next, expected_version: version, approved_version: update.version };
  await assert.rejects(city.blocks.update({ ...change, affected_rules: 0 }), /impact/);
  await city.blocks.update({ ...change, affected_rules: 2 });
  await until(() => sockets[2].closed);
  await assert.rejects(agents[1].subscriptions.add(subscription(version).replace("apple_alert", "stale"), "demo"), /hook_watch_input_invalid/);
});

/** 仅替换 DNS 和 HTTPS 传输，执行宿主地址选择、认证、取消和响应限制。 */
test("工程 HTTPS：按版本授权，固定解析地址，拒绝重定向和超限响应", async t => {
  const target = { url: "https://market.example.com/quote", bearer: "market" };
  const controller = new AbortController();
  let addresses = ["127.0.0.1"];
  let status = 200;
  let body = JSON.stringify({ cents: 123 });
  const calls = [];
  t.mock.method(Resolver.prototype, "resolve4", async () => addresses);
  const transport = t.mock.method(https, "get", (url, options, receive) => {
    const response = Object.assign(new PassThrough(), { statusCode: status });
    calls.push({ url, options });
    queueMicrotask(() => { receive(response); response.end(body); });
    return new EventEmitter();
  });
  syncBuiltinESMExports();
  t.after(() => { transport.mock.restore(); syncBuiltinESMExports(); });
  const host = new ProjectNetwork((block, version, url, alias) =>
    block === "stock" && version === "v1" && url === target.url && alias === "market" ? "fixture" : undefined);
  const get = (version = "v1") => host.get(target, "stock", version, { symbol: "A&B" }, controller.signal);
  await assert.rejects(get(), /project_http_failed/);
  addresses = ["93.184.216.34"];
  await assert.rejects(get("v2"), /project_http_failed/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await get(), { cents: 123 });
  const { url, options } = calls[0];
  assert.equal(url.href, target.url + "?symbol=A%26B");
  assert.equal(options.headers.Authorization, "Bearer fixture");
  addresses = ["127.0.0.1"];
  options.lookup(url.hostname, {}, (error, ip) => { assert.ifError(error); assert.equal(ip, "93.184.216.34"); });
  addresses = ["93.184.216.34"];
  status = 302;
  await assert.rejects(get(), /project_http_failed/);
  status = 200;
  body = JSON.stringify("x".repeat(65536));
  await assert.rejects(get(), /project_http_failed/);
  controller.abort();
  await assert.rejects(get(), /project_http_failed/);
  assert.equal(calls.length, 3);
});
