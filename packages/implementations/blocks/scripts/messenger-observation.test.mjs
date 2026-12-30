/** 真实 SQLite 和 City，模拟平台入站，验证各规则独立消费同一接收日志。 */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Agent, City, Workspace, LocalStorageProvider } from "@downcity/city";
import { MockModelClient } from "../../../agent/scripts/ModelClientMock.mjs";
import { MessengerBlock } from "../bin/messenger/MessengerBlock.js";

test("两个 Agent 独立观察，不复制回复路由，按游标恢复未通知的消息", { timeout: 30000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "city-inbox-"));
  const events = [];
  let city, owner, observer, block;
  t.after(async () => {
    try { await city?.close(); } finally { await rm(root, { recursive: true, force: true }); }
  });
  const channel_instances = new WeakSet();
  async function start() {
    const model = new MockModelClient({ id: "test", generate: async () => ({ text: "ok" }) });
    owner = new Agent({ id: "ada", model });
    observer = new Agent({ id: "ben" });
    city = new City({
    downtown: fixture_downtown(),
      block_host: { channel_instances },
      name: "test", storage: new LocalStorageProvider(root), agents: [owner, observer],
      workspaces: [new Workspace({ id: "demo", path: root })],
      runtime: { program_executor: async ({ data }, context) => {
        events.push(`${context.agent_id}:${data.fields.message_id}`);
        return { kind: "done", value: "ok" };
      } },
    }).host;
    await owner.hooks.list();
    block = new MessengerBlock();
    channel_instances.add(block);
    await city.blocks.add(block);
    await city.blocks.settled();
  }
  function receive(message_id, account_id = "bot", sender = "s") {
    return block.runtime.receive_message({ account_id, provider: "telegram", enabled: true,
      ...(account_id === "unrouted" ? {} : { agent_id: "ada" }) }, {
      chatId: "channel", chatType: "private", user_id: sender, message_id,
      text: `body-${message_id}`, receivedAt: new Date().toISOString(),
    });
  }
  async function wait_for(expected) {
    for (let i = 0; i < 250; i++) {
      const views = await Promise.all([owner.hooks.list(), observer.hooks.list()]);
      const runs = views.flat().flatMap(item => item.runs);
      if (events.length >= expected.length && runs.every(run => ["done", "filtered"].includes(run.status))) {
        assert.deepEqual(events.slice().sort(), expected.slice().sort());
        return;
      }
      await delay(20);
    }
    assert.fail(JSON.stringify({ events, expected, owner: await owner.hooks.list(), observer: await observer.hooks.list() }));
  }
  const all = { id: "all", workspace_id: "demo", on: { watch: "messenger.received" }, action: { id: "inspect", version: "1" } };
  await start();
  // 只替换平台连接；保留真实账号生命周期、出站调度与接收日志。
  let starts = 0;
  let attempts = 0;
  let connected = true;
  const runtime = block.runtime;
  runtime.create_connector = async () => ({
    async start() { starts++; },
    async stop() {},
    getExecutorStatus: () => ({ running: true, detail: {}, linkState: connected ? "connected" : "disconnected" }),
    sendToolAction: async () => ({ success: true }),
    async sendToolContent({ chatId }) {
      if (chatId !== "timeout") return { success: true };
      attempts++;
      connected = false;
      throw new Error("network timeout");
    },
  });
  await runtime.restart_account({ account_id: "bot", provider: "telegram", enabled: true, agent_id: "ada" });
  assert.equal(runtime.get_account_state("bot").state, "connected");
  await receive("old");
  const first = await owner.hooks.save(all);
  await observer.hooks.save({ ...all, id: "bot", on: { ...all.on, account_id: "bot" }, filter: { sender_id: "s" } });
  const accepted = await Promise.all([receive("1"), receive("1")]);
  assert.deepEqual(accepted.map(item => item.position).sort(), [0, 1]);
  const expected = ["ada:1", "ben:1"];
  await wait_for(expected);
  await receive("2", "other");
  await receive("3", "bot", "other");
  expected.push("ada:2", "ada:3");
  await wait_for(expected);
  assert.equal((await observer.hooks.list())[0].runs[0].status, "filtered");
  const paused = await owner.hooks.save({ ...all, paused: true }, first.version);
  await receive("4");
  expected.push("ben:4");
  await wait_for(expected);
  await owner.hooks.save(all, paused.version);
  await receive("5");
  expected.push("ada:5", "ben:5");
  await wait_for(expected);
  assert.deepEqual(block.runtime.store.list_conversations().map(row => row.agent_id), ["ada", "ada"]);
  assert(!JSON.stringify(await owner.hooks.list()).includes("body-"));

  assert.equal(starts, 1);
  const item = runtime.store.insert_outbound({ account_id: "bot", operation: "message",
    payload: { chat_id: "timeout", content: [{ type: "text", text: "report" }] } });
  await runtime.drain_outbox();
  assert.equal(runtime.store.get_outbound(item.delivery_id).status, "failed");
  connected = true;
  await runtime.drain_outbox();
  assert.equal(attempts, 1);

  // 模拟 Inbox 已落盘、唤醒信号丢失。重启后只能从持久游标继续。
  block.runtime.received.notify = () => {};
  await receive("6");
  await city.close();
  assert.equal(events.length, expected.length);
  await start();
  expected.push("ada:6", "ben:6");
  await wait_for(expected);
  await receive("6");
  await city.blocks.remove("messenger");
  assert.equal((await owner.hooks.list())[0].state, "unavailable");
  block = new MessengerBlock();
  await assert.rejects(city.blocks.add(block), /messenger_interaction_unavailable/);
  block = new MessengerBlock();
  channel_instances.add(block);
  await city.blocks.add(block);
  await receive("7");
  expected.push("ada:7", "ben:7");
  await wait_for(expected);
  for (let i = 0; i < 2; i++) await assert.rejects(receive("8", "unrouted"), /no agent_id/u);
  expected.push("ada:8");
  await wait_for(expected);
});
