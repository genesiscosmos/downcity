/** 在独立进程内运行真实 City 和本地发件箱；只在指定写入边界模拟进程退出。 */
import { fixture_downtown } from "../../../../city/test/helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Agent, City, LocalStorageProvider, Workspace } from "@downcity/city";
import { SessionAssistantOutputAdapter } from "../../../../agent/bin/session/messages/SessionAssistantOutputAdapter.js";
import { MockModelClient } from "../../../../agent/scripts/ModelClientMock.mjs";
import { MessengerBlock } from "../../bin/messenger/MessengerBlock.js";

const [root, mode] = process.argv.slice(2);
const trace = join(root, "audit.log");
const record = event => appendFileSync(trace, JSON.stringify(event) + "\n");
const interrupt = point => { if (mode === point) process.exit(71); };
const workspace = new Workspace({ id: "demo", path: root });
const model = new MockModelClient({ id: "ada", generate: async ({ prompt, tools }) => {
  if (!tools?.length) return { text: "Title" };
  const final = JSON.stringify(prompt).includes("FINALIZE_ISSUE");
  record({ model: final ? "deadline" : "start" });
  if (final) interrupt("during-model");
  return { text: final ? "report" : "opening" };
} });
const agent = new Agent({ id: "ada", model });
const messenger = new MessengerBlock();
const delayed = mode === "recover" && process.argv[4] === "after-confirm";
const city = new City({ downtown: fixture_downtown(), block_host: { channel_instances: new WeakSet([messenger]) }, name: "test", agents: [agent], workspaces: [workspace],
  storage: new LocalStorageProvider(root), blocks: delayed ? [] : [messenger] }).host;
await city.blocks.settled();
const hooks = agent.hooks;
if (delayed) {
  const [view] = await hooks.list();
  assert.equal(view.state, "unavailable");
  assert.equal(view.runs[0].status, "running");
  await city.blocks.add(messenger);
  await city.blocks.settled();
}
const runtime = messenger.runtime;
const bot = { account_id: "bot", provider: "telegram", enabled: true, name: "test", bot_token: "fixture" };
runtime.context = { ...runtime.context, config: { get: () => ({ accounts: [bot] }) } };
runtime.create_connector = async () => ({
  async start() {}, async stop() {},
  getExecutorStatus: () => ({ running: true, detail: {}, linkState: "connected" }),
  async sendToolContent(input) {
    record({ send: input.content[0].text });
    interrupt("during-send");
    return { success: true, external_message_id: "501" };
  },
});
await runtime.restart_account(bot);
const store = runtime.store;
const insert = store.insert_outbound.bind(store);
store.insert_outbound = input => {
  const row = insert(input);
  record({ outbox: row.delivery_id });
  interrupt("after-insert");
  return row;
};
const complete = store.complete_outbound.bind(store);
store.complete_outbound = (...args) => {
  complete(...args);
  interrupt("after-confirm");
};

async function settled(phase) {
  for (let n = 0; n < 300; n++) {
    const run = (await hooks.list())[0]?.runs[0];
    if (run?.phase === phase && ["failed", "done"].includes(run.status)) return run;
    await delay(20);
  }
  assert.fail(`No settled ${phase} run`);
}

if (mode !== "recover") {
  const timers = new Map();
  city.blocks.get("clock").events.daily.start = source => {
    timers.set(source.input.time, source);
    return () => timers.delete(source.input.time);
  };
  const signal = time => timers.get(time).emit({ id: "Asia/Shanghai/2026-12-18",
    occurred_at: Date.parse(`2026-12-18T${time}:00+08:00`),
    fields: { time, date: "2026-12-18", timezone: "Asia/Shanghai", weekday: 5 } });
  const rule = { id: "release", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "Asia/Shanghai" },
    action: "主持发布评审，核对分歧后形成日报。", filter: { time: "10:30" },
    deadline: { time: "11:30", action: "FINALIZE_ISSUE：只根据已有材料定稿。", messenger: { account_id: "bot", chat_id: "recipient" } } };

  await hooks.save(rule);
  await signal("10:30");
  const start = await settled("start");
  assert.equal(start.status, "done");
  const main = await agent.sessions.ensure_session({ creation_key: start.request_id, workspace });
  // 仅拦截定稿轮，且等存储确认后再退出。模型调用与交接使用不同的中断点。
  if (mode === "after-handoff") {
    const adapter = SessionAssistantOutputAdapter.prototype;
    const append = adapter.append_input;
    adapter.append_input = async function (input, ...args) {
      const result = await append.call(this, input, ...args);
      if (input.kind === "program_handoff") interrupt("after-handoff");
      return result;
    };
  }
  const execute = main.execute.bind(main);
  main.execute = async input => {
    if (!input.request_id.endsWith(":delivery")) return execute(input);
    interrupt("before-submit");
    const handle = await execute(input);
    handle.finished.then(() => interrupt("after-turn"));
    return handle;
  };
  await signal("11:30");
}
const run = await settled("deadline");
assert.equal(mode, "recover", "expected interruption did not occur");
// 重启时连接可能稍晚就绪；在隔离子进程中让离线推迟的消息到期。
const real_now = Date.now;
Date.now = () => real_now() + 60_000;
try { await runtime.kick_outbox(); } finally { Date.now = real_now; }
const log = readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
assert.deepEqual(log.flatMap(event => event.model ?? []), ["start", "deadline"]);
const [view] = await hooks.list();
assert.equal(view.activity.model_turns, 2, "恢复不能再占用一次模型配额");
if (process.argv[4] === "during-model") {
  assert.equal(run.status, "failed");
  assert.equal(run.delivery_id, undefined);
  assert(!log.some(event => event.outbox || event.send));
  await city.close();
  process.exit(0);
}
assert.deepEqual(log.flatMap(event => event.send ?? []), ["report"]);
assert.deepEqual(log.flatMap(event => event.outbox ?? []), [run.delivery_id]);
const row = store.get_outbound(run.delivery_id);
assert.equal(row.attempt_count, 1);
if (process.argv[4] === "during-send") {
  assert.equal(row.status, "failed");
  assert.equal(run.error, "hook_delivery_unconfirmed");
  assert.equal(run.status, "failed");
} else {
  assert.equal(row.status, "delivered");
  assert.equal(row.external_message_id, "501");
  assert.equal(run.status, "done");
}
const target = { account_id: "bot", chat_id: "recipient" };
const key = JSON.stringify(["daily", "release", run.issue]);
assert.equal(runtime.read_receipt(agent.id, workspace.id, target, key).delivery_id, run.delivery_id);
assert.equal(runtime.read_receipt("ben", workspace.id, target, key), null);
assert.equal(runtime.read_receipt(agent.id, "other", target, key), null);
assert.equal(runtime.read_receipt(agent.id, workspace.id, { ...target, thread_id: "2" }, key), null);
await hooks.remove("release", view.version);
const guard = city.hook_runtimes.get(agent.id);
await assert.rejects(guard.check_delivery(run.session_id), /hook_delivery_reserved/);
const ordinary = await agent.sessions.ensure_session({ creation_key: "ordinary", workspace });
await guard.check_delivery(ordinary.id);
await city.close();
