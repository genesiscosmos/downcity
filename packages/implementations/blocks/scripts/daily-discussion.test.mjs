/** 日报验收：真实 City、Session、回传和 SQLite。模型、截止信号与平台回执使用测试夹具。 */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import test from "node:test";
import { Agent, City, LocalStorageProvider, Workspace } from "@downcity/city";
import { SESSION_HOOK_POINTS } from "@downcity/type";
import { MockModelClient } from "../../../agent/scripts/ModelClientMock.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { MessengerBlock } from "../bin/messenger/MessengerBlock.js";
import { MessengerStore } from "../bin/messenger/storage/MessengerStore.js";

/** 模拟上游模型消息。回访只使用 session.start 的真实返回地址。 */
function consult(call_id, action, args) {
  return { type: "tool_call", tool_name: "session", tool_call_id: call_id, input: { action, args } };
}

function discussion_model(id, calls, review) {
  return new MockModelClient({ id, generate: async ({ prompt, tools }) => {
    if (!tools?.length) return { text: "AI 产品日报" };
    const parts = prompt.flatMap(message => message.content);
    const text = parts.map(part => part.text).join("\n");
    calls.push(id);
    if (id === "cy" && calls.filter(value => value === "cy").length === 2) return { text: "D2_LATENCY_OK" };
    if (id === "ben" && calls.filter(value => value === "ben").length === 3) return { text: "D2_COST_OK" };
    if (id === "ada" && text.includes("D2_COST_OK") && text.includes("D2_LATENCY_OK")) {
      assert.doesNotMatch(JSON.stringify(prompt), /复核后建议仅限小流量|补充意见已归档|截止稿：复核缺席|成本超标|P95=180ms/);
      return { text: text.includes("FINALIZE_ISSUE") ? "截止稿：成本与延迟均达标" : "D2_READY" };
    }
    if (id === "cy") return { text: "P95=180ms" };
    if (id === "ben") {
      if (text.includes("P95=180ms") && text.includes("成本超标")) {
        review.started.resolve();
        await review.release.promise;
        return { text: "复核后建议仅限小流量" };
      }
      return { text: "成本超标" };
    }
    if (text.includes("FINALIZE_ISSUE")) {
      if (text.includes("截止稿：复核缺席") && text.includes("复核后建议仅限小流量")) return { text: "补充意见已归档" };
      return { text: text.includes("复核后建议仅限小流量") ? "截止稿：仅做小流量试点" : "截止稿：复核缺席" };
    }
    if (!parts.some(part => part.toolCallId === "premature")) {
      return { finishReason: "tool-calls", content: [{ type: "tool_call", tool_name: "messenger", tool_call_id: "premature",
        input: { action: "send", args: { account_id: "bot", chat_id: "recipient", content: [{ type: "text", text: "未定稿" }] } } }] };
    }
    if (!JSON.stringify(parts).includes("hook_delivery_reserved")) throw new Error("missing delivery guard");
    const start = parts.find(part => part.type === "tool-result" && part.toolCallId === "cost");
    if (!start) return { finishReason: "tool-calls", content: [
      consult("cost", "start", { agent_id: "ben", workspace_id: "demo", query: "评审发布成本" }),
      consult("latency", "start", { agent_id: "cy", workspace_id: "demo", query: "评审发布性能" }),
    ] };
    if (text.includes("复核后建议仅限小流量")) {
      review.received.resolve();
      await review.resume.promise;
      return { text: "日报：延迟达标，因成本超标仅做小流量试点" };
    }
    if (text.includes("成本超标") && text.includes("P95=180ms") && !parts.some(part => part.toolCallId === "review")) {
      const { agent_id, session_id } = start.output[0].value.data;
      return { finishReason: "tool-calls", content: [consult("review", "input", {
        agent_id, session_id, query: "性能评审 P95=180ms，请结合你的成本评审复核发布范围。",
      })] };
    }
    return { text: "等待讨论结果" };
  } });
}

test("截止与复核处理并发，等待原 Main 空闲后只交付一次", { timeout: 15000 }, t => discussion(t, false));
test("截止时缺少复核，意见晚到仍回原 Main 且不重发", { timeout: 15000 }, t => discussion(t, true));

test("两期交错，迟到复核只回原主持会话，两天分别交付一次", { timeout: 20000 }, t => discussion(t, true, true));

async function discussion(t, late, cross_day = false) {
  const review = {
    started: Promise.withResolvers(), release: Promise.withResolvers(),
    received: Promise.withResolvers(), resume: Promise.withResolvers(),
  };
  if (!late) review.release.resolve();
  const root = await mkdtemp(join(tmpdir(), "city-discussion-"));
  const calls = [];
  const workspace = new Workspace({ id: "demo", path: root });
  const agents = ["ada", "ben", "cy"].map(id => new Agent({ id, model: discussion_model(id, calls, review) }));
  const final = Promise.withResolvers();
  const second = Promise.withResolvers();
  const completed = Object.assign(async ({ context, value }) => {
    if (context.agent.id === "ada" && value.result?.text?.includes("D2_READY")) second.resolve(value);
    if (context.agent.id === "ada" && value.status === "completed" && value.result.text.includes(late ? "补充意见已归档" : "日报：")) {
      final.resolve(value);
    }
  }, { handler_id: "issue_ready" });
  const messenger = new MessengerBlock();
  const city = new City({ downtown: fixture_downtown(), block_host: { channel_instances: new WeakSet([messenger]) }, name: "test", agents, workspaces: [workspace], storage: new LocalStorageProvider(root),
    blocks: [{ name: "discussion", title: "Discussion", description: "Report fixture", actions: {},
      session_hooks: { effect: { [SESSION_HOOK_POINTS.turn_committed]: [completed] } } }],
  }).host;
  t.after(async () => {
    review.resume.resolve();
    review.release.resolve();
    try { await city.close(); } finally { await rm(root, { recursive: true, force: true }); }
  });
  await city.blocks.settled();
  const issue = "release:Asia/Shanghai:2026-12-18";
  await city.blocks.add(messenger);
  await city.blocks.settled();
  const runtime = messenger.runtime;
  const bot = { account_id: "bot", provider: "telegram", enabled: true, name: "test", bot_token: "fixture" };
  runtime.context = { ...runtime.context, config: { get: () => ({ accounts: [bot] }) } };
  const sent = [];
  runtime.create_connector = async () => ({
    async start() {}, async stop() {},
    getExecutorStatus: () => ({ running: true, detail: {}, linkState: "connected" }),
    async sendToolContent(input) { sent.push(input); return { success: true, external_message_id: String(500 + sent.length) }; },
  });
  await runtime.restart_account(bot);
  const timers = new Map();
  city.blocks.get("clock").events.daily.start = source => {
    timers.set(source.input.time, source);
    return () => timers.delete(source.input.time);
  };
  let day = 18;
  const signal = time => timers.get(time).emit({ id: `Asia/Shanghai/2026-12-${day}`,
    occurred_at: Date.parse(`2026-12-${day}T${time}:00+08:00`),
    fields: { time, date: `2026-12-${day}`, timezone: "Asia/Shanghai", weekday: day - 13 } });
  const hooks = agents[0].hooks;
  const rule = { id: "release", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "Asia/Shanghai" },
    action: "主持发布评审，核对分歧后形成日报。", filter: { time: "10:30" },
    deadline: { time: "11:30", action: "FINALIZE_ISSUE：只根据已有材料定稿。", messenger: { account_id: "bot", chat_id: "recipient" } } };
  await assert.rejects(hooks.save({ ...rule, deadline: { ...rule.deadline, time: "10:30" } }));
  const saved = await hooks.save(rule);
  assert.deepEqual([...timers.keys()], ["10:30", "11:30"]);
  await signal("11:30");
  assert.equal((await hooks.list())[0].runs.length, 0);
  await Promise.all([signal("10:30"), signal("10:30")]);
  await (late ? review.started.promise : review.received.promise);
  let conflicts = 0;
  if (!late) {
    // 复核已经进入主持轮。确认真实 Session 拒绝占用后才释放模型，禁止依赖延时碰运气。
    const [start] = (await hooks.list())[0].runs;
    const main = await agents[0].sessions.ensure_session({ creation_key: start.request_id, workspace });
    const execute = main.execute.bind(main);
    t.mock.method(main, "execute", async input => {
      try { return await execute(input); }
      catch (error) {
        if (error.name === "SessionBusyError") {
          conflicts++;
          review.resume.resolve();
        }
        throw error;
      }
    });
  }
  assert.equal(sent.length, 0);
  assert.equal(calls.filter(id => id === "ben").length, 2);
  assert.equal(calls.filter(id => id === "cy").length, 1);
  async function finish(n) {
    await Promise.all([signal("11:30"), signal("11:30")]);
    for (let i = 0; i < 250; i++) {
      const { runs } = (await hooks.list())[0];
      assert(!runs.some(r => r.status === "failed"), JSON.stringify(runs));
      if (runs.length === n * 2 && runs.every(r => r.status === "done") && sent.length === n) return runs;
      await delay(20);
    }
    assert.fail(JSON.stringify(await hooks.list()));
  }
  const runs = await finish(1);
  if (cross_day) {
    // 先让次日两份意见进入新的主持会话，再放行首日复核。
    day++;
    await Promise.all([signal("10:30"), signal("10:30")]);
    const today = await second.promise;
    assert.notEqual(today.session_id, runs[0].session_id);
    review.release.resolve();
    assert.equal((await final.promise).session_id, runs[0].session_id);
    assert.equal(sent.length, 1);
    const all = await finish(2);
    assert.deepEqual(all.map(run => run.session_id), [today.session_id, today.session_id, runs[0].session_id, runs[0].session_id]);
    assert.deepEqual(sent.map(row => row.content[0].text), ["截止稿：复核缺席", "截止稿：成本与延迟均达标"]);
    assert.notEqual(all[0].delivery_id, runs[0].delivery_id);
    for (const [index, run] of [runs[0], all[0]].entries()) {
      const key = JSON.stringify(["daily", rule.id, run.issue]);
      const receipt = runtime.read_receipt("ada", workspace.id, rule.deadline.messenger, key);
      assert.equal(receipt.delivery_id, run.delivery_id);
      assert.equal(receipt.external_message_id, String(501 + index));
      assert.equal(receipt.status, "delivered");
      assert.equal(runtime.store.get_outbound(receipt.delivery_id).attempt_count, 1);
    }
    await hooks.remove(rule.id, saved.version);
    return;
  }
  assert.deepEqual(runs.map(run => [run.phase, run.status, run.error]), [["deadline", "done", undefined], ["start", "done", undefined]]);
  review.release.resolve();
  const event = await final.promise;
  assert(runs.every(run => run.session_id === event.session_id));
  assert.notEqual(runs[0].turn_id, runs[1].turn_id);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, "recipient");
  assert.equal(sent[0].content[0].text, late ? "截止稿：复核缺席" : "截止稿：仅做小流量试点");
  assert.equal(runtime.store.get_outbound(runs[0].delivery_id).status, "delivered");
  assert.equal(runtime.store.get_outbound(runs[0].delivery_id).external_message_id, "501");
  const repeated = await runtime.send_from_agent({ agent_id: "ada", workspace, account_id: "bot", chat_id: "recipient",
    content: [{ type: "text", text: "late revision" }], once_key: JSON.stringify(["daily", rule.id, runs[0].issue]) });
  assert.equal(repeated.delivery_id, runs[0].delivery_id);
  assert.equal(repeated.status, "delivered");
  assert.equal(sent.length, 1);
  await hooks.remove(rule.id, saved.version);
  assert.equal(timers.size, 0);
  if (!late) {
    assert(conflicts > 0);
    await check_delivery(root, issue, event.result.text);
  }
}

/** 两个 Worker 同时首次打开空库，再同步提交截止稿与回调稿。 */
async function check_delivery(root, issue, report) {
  const path = join(root, "outbox");
  const delivery_id = `${issue}:bot:recipient`;
  const entry = text => ({ delivery_id, account_id: "bot", operation: "message",
    payload: { chat_id: "recipient", content: [{ type: "text", text }] } });
  const candidates = [report, "日报：缺少复核，注明缺项"];
  const workers = candidates.map(text => new Worker(new URL("./fixtures/report-outbox.mjs", import.meta.url), {
    workerData: { path, entry: entry(text) },
  }));
  const collect = async signal => {
    const results = workers.map(worker => once(worker, "message"));
    if (signal) for (const worker of workers) worker.postMessage(signal);
    return (await Promise.all(results)).map(([result]) => result);
  };
  try {
    assert.deepEqual(await collect(), ["ready", "ready"]);
    await assert.rejects(stat(path), { code: "ENOENT" });
    assert.deepEqual(await collect("open"), ["opened", "opened"]);
    const attempts = await collect("submit");
    assert.equal(attempts.filter(row => row.claimed).length, 1);
    assert.deepEqual(attempts.map(row => row.saved), [attempts[0].saved, attempts[0].saved]);
    assert(candidates.includes(attempts[0].saved));
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
  const restarted = new MessengerStore(path);
  try {
    restarted.recover_on_startup();
    for (const text of [...candidates, report + "（修订）"]) {
      const receipt = restarted.insert_outbound(entry(text));
      assert.equal(receipt.external_message_id, "receipt");
      assert.equal(receipt.status, "delivered");
      assert.equal(receipt.attempt_count, 1);
    }
    assert.equal(restarted.lease_next_outbound(10000), null);
  } finally { restarted.close(); }
}
