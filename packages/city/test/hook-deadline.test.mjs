/** 使用持久 Session 和本地规则库跨 City 重启；仅替换时钟和模型。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Agent, City, LocalStorageProvider, Workspace } from "../bin/index.js";
import { CityClock, clock_event } from "../bin/clock/Clock.js";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";

const rule = { id: "report", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "Asia/Shanghai" },
  action: "Collect feedback", deadline: { time: "11:30", action: "Mark missing reviews" } };

async function settled(hooks, count) {
  for (let i = 0; i < 300; i++) {
    const [view] = await hooks.list();
    if (view.runs.length === count && view.runs.every(run => !["pending", "running"].includes(run.status))) {
      assert(view.runs.every(run => run.status === "done"), JSON.stringify(view.runs));
      return view.runs;
    }
    await delay(10);
  }
  assert.fail(JSON.stringify(await hooks.list()));
}

test("重启继续当天讨论，截止缺项留在原 Session；编辑与暂停撤销旧版截止", async t => {
  const root = await mkdtemp(join(tmpdir(), "hook-deadline-"));
  const timers = new Map();
  t.mock.method(CityClock.prototype, "observe", (on, receive) => {
    timers.set(on.time, day => receive(clock_event(on, Date.parse(`${day}T${on.time}:00+08:00`))));
    return () => timers.delete(on.time);
  });
  const prompts = [];
  let city;
  async function open() {
    const model = new MockModelClient({ id: "local", generate: async ({ prompt, tools }) => {
      if (!tools?.length) return { text: "Report" };
      prompts.push(JSON.stringify(prompt));
      return { text: prompts.length === 1 ? "waiting-for-review" : "review missing" };
    } });
    const agent = new Agent({ id: "host", model });
    city = new City({ downtown: fixture_downtown(), name: "daily", agents: [agent], workspaces: [new Workspace({ id: "demo", path: root })],
      storage: new LocalStorageProvider(root) }).host;
    await city.blocks.settled();
    await agent.hooks.list();
    return agent.hooks;
  }
  t.after(async () => {
    try { await city?.close(); } finally { await rm(root, { recursive: true, force: true }); }
  });
  const first = await open();
  const saved = await first.save(rule);
  await timers.get("10:30")("2026-12-18");
  const [start] = await settled(first, 1);
  await city.close();
  assert.equal(timers.size, 0);
  const hooks = await open();
  await timers.get("10:30")("2026-12-18");
  await timers.get("11:30")("2026-12-18");
  const [deadline] = await settled(hooks, 2);
  assert.equal(deadline.session_id, start.session_id);
  assert.equal(deadline.phase, "deadline");
  assert.equal(deadline.issue, start.issue);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /waiting-for-review/);
  assert.match(prompts[1], /Mark missing reviews/);
  await timers.get("10:30")("2026-12-19");
  const [next] = await settled(hooks, 3);
  assert.notEqual(next.session_id, start.session_id);
  const old_deadline = timers.get("11:30");
  const edited = await hooks.save({ ...rule, action: "Updated" }, saved.version);
  await old_deadline("2026-12-19");
  await timers.get("11:30")("2026-12-19");
  await timers.get("10:30")("2026-12-20");
  await settled(hooks, 4);
  const paused = await hooks.save({ ...rule, paused: true }, edited.version);
  assert.equal(timers.size, 0);
  const resumed = await hooks.save(rule, paused.version);
  await timers.get("11:30")("2026-12-20");
  assert.equal((await hooks.list())[0].runs.length, 4);
  // 新版开工过滤不命中，截止不能创建工作；用 32 次真实结算裁掉原主持记录。
  const filtered = await hooks.save({ ...rule, filter: { time: "09:30" } }, resumed.version);
  for (let day = 1; day <= 32; day++) {
    const date = new Date(Date.UTC(2027, 0, day)).toISOString().slice(0, 10);
    await timers.get("10:30")(date);
    await timers.get("11:30")(date);
  }
  const [view] = await hooks.list();
  assert.equal(view.runs.length, 32);
  assert(view.runs.every(run => run.phase === "start" && run.status === "filtered"));
  await assert.rejects(city.hook_runtimes.get("host").check_delivery(start.session_id), /hook_delivery_reserved/);
  // 收件能力缺席时，待定稿期次仍需要开工记录；32 条后来的过滤项不能挤掉它。
  const held = await hooks.save({ ...rule, filter: { date: "2027-03-01" }, deadline: {
    ...rule.deadline, messenger: { account_id: "fixture", chat_id: "recipient" },
  } }, filtered.version);
  await timers.get("10:30")("2027-03-01");
  for (let i = 0; i < 300 && (await hooks.list())[0].runs[0].status !== "done"; i++) await delay(10);
  const opening = (await hooks.list())[0].runs[0];
  assert.equal(opening.status, "done");
  await timers.get("11:30")("2027-03-01");
  for (let day = 2; day <= 33; day++) {
    await timers.get("10:30")(new Date(Date.UTC(2027, 2, day)).toISOString().slice(0, 10));
  }
  const [backlog] = await hooks.list();
  assert.equal(backlog.runs.length, 34);
  assert.equal(backlog.runs.at(-1).session_id, opening.session_id);
  assert.equal(backlog.runs.at(-2).status, "pending");
  await hooks.remove(rule.id, held.version);
  await city.close();
  await open();
  await assert.rejects(city.hook_runtimes.get("host").check_delivery(start.session_id), /hook_delivery_reserved/);
  assert.equal(timers.size, 0);
});
