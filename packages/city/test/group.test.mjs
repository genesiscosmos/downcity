/** Group 成员选择、整轮执行、持久化、恢复与取消回归测试。 */
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { Agent, Group, Session } from "@downcity/agent";
import { City } from "../bin/index.js";
import { LocalStorageProvider, Workspace } from "@downcity/city";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";

async function wait_for_group_idle(group_session, timeout_ms = 1000) {
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      unsubscribe();
      clearTimeout(timer);
      resolve();
    };
    const unsubscribe = group_session.subscribe((event) => {
      if (event.type === "status" && ["idle", "failed", "stopped"].includes(event.phase) && event.members.every((member) => !member.running)) finish();
    });
    const timer = setTimeout(finish, timeout_ms);
  });
  return await group_session.messages();
}

async function wait_for_group_title(group_session, timeout_ms = 1000) {
  return await new Promise((resolve, reject) => {
    const unsubscribe = group_session.subscribe((event) => {
      if (event.type !== "title") return;
      clearTimeout(timer);
      unsubscribe();
      resolve(event.title);
    });
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error("Timed out waiting for GroupSession title"));
    }, timeout_ms);
  });
}

// 测试专用策略：生产代码不再提供隐式规则调度，行为测试显式注入最小策略。
const test_dispatch_strategy = {
  decide_dispatch({ trigger, current_message, members }) {
    if (trigger === "auto") return create_test_decision();
    const collective = /你们|大家|各自|分别|同时|一起|所有人/.test(current_message.text);
    const selected_members = collective ? members : members.slice(0, 1);
    return create_test_decision(selected_members.map((member) => member.agent_id));
  },
};

function create_test_decision(member_ids = []) {
  return { member_ids };
}

class RecordingSession extends Session {
  static created = [];

  async prompt(input) {
    RecordingSession.created.push({ agent_id: this.agent_id, query: input.query });
    return {
      id: `turn-${this.id}`,
      result: null,
      finished: Promise.resolve({ turn_id: `turn-${this.id}`, text: `reply:${this.agent_id}`, success: true }),
    };
  }
}

test("Group broadcasts user messages and collects member replies", async () => {
  RecordingSession.created = [];
  const city = new City({ name: "test" }).host;
  const architect = new Agent({ id: "architect", session_class: RecordingSession });
  const reviewer = new Agent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({ id: "delivery", members: [architect, reviewer], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  const prompt_result = await group_session.prompt({ query: "大家分别 analyze payment" });
  assert.equal(prompt_result.success, true);
  assert.match(prompt_result.turn_id, /^group-turn-/);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["architect", "reviewer"]);
  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.sender_id, message.text]), [
    ["user", "user", "大家分别 analyze payment"],
    ["agent", "architect", "reply:architect"],
    ["agent", "reviewer", "reply:reviewer"],
  ]);
  const architect_sessions = await architect.sessions.list({ type: "chat", kind: "group" });
  assert.equal(architect_sessions.items.length, 1);
  assert.deepEqual((({ type, kind, group_id, group_session_id }) => ({ type, kind, group_id, group_session_id }))(architect_sessions.items[0]), { type: "chat", kind: "group", group_id: "delivery", group_session_id: group_session.id });
  await city.close();
});

test("Group decision selects responders and receives the whole completed round", async () => {
  RecordingSession.created = [];
  const calls = [];
  const model = {
    async decision(input) {
      calls.push(input);
      return { answers: input.questions.map((question) => ({
        question_id: question.id,
        value: JSON.parse(question.id)[0] === (calls.length === 1 ? "parallel" : "complete"),
        probability: 0.9,
      })) };
    },
  };
  const city = new City({ name: "test" }).host;
  const architect = new Agent({ id: "architect", name: "架构师", description: "系统设计", session_class: RecordingSession });
  const reviewer = new Agent({ id: "reviewer", name: "审查员", description: "代码审查", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({ id: "decision-group", instruction: "交付可靠的软件变更", model, members: [architect, reviewer] });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "大家评审方案" });
  await wait_for_group_idle(session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["architect", "reviewer"]);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].questions.some(item => JSON.parse(item.id)[0] === "parallel"));
  assert.ok(calls[1].questions.some(item => JSON.parse(item.id)[0] === "complete"));
  const first_state = JSON.parse(calls[0].state.text);
  assert.equal(first_state.group.instruction, "交付可靠的软件变更");
  assert.equal(first_state.pending_messages.length, 1);
  const second_state = JSON.parse(calls[1].state.text);
  assert.deepEqual(second_state.pending_messages.map((message) => message.sender_id), ["architect", "reviewer"]);
  assert.doesNotMatch(RecordingSession.created[0].query, /Assignment:/);
  await city.close();
});

test("Idle user input selects one fallback member and empty auto selection ends", async () => {
  RecordingSession.created = [];
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "empty-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "empty-group", members: [agent], model: {
    decision: async (input) => ({ answers: input.questions.map(({ id }) => ({ question_id: id, value: false, probability: 0.9 })) }),
  } });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "已经完成" });
  await wait_for_group_idle(session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["empty-agent"]);
  assert.deepEqual((await session.messages()).map((message) => message.sender_type), ["user", "agent"]);
  await city.close();
});

test("Custom dispatch rejects unknown and duplicate members", async () => {
  for (const member_ids of [["unknown"], ["known", "known"]]) {
    RecordingSession.created = [];
    const city = new City({ name: "test" }).host;
    const agent = new Agent({ id: "known", session_class: RecordingSession });
    city.agents.add(agent);
    const group = new Group({ id: "invalid-group", members: [agent], dispatch_strategy: {
      decide_dispatch: () => ({ member_ids }),
    } });
    city.groups.add(group);
    const session = await group.sessions.create();
    await session.prompt({ query: "请回答" });
    await wait_for_group_idle(session);
    assert.deepEqual(RecordingSession.created, []);
    assert.match((await session.messages()).at(-1).text, /unknown or duplicate member/);
    await city.close();
  }
});

test("Group 没有 model 且未注入策略时记录调度失败", async () => {
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "model-required-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "model-required-group", members: [agent] });
  city.groups.add(group);
  const group_session = await group.sessions.create();

  await group_session.prompt({ query: "请回答" });
  await wait_for_group_idle(group_session);

  assert.deepEqual((await group_session.messages()).map((message) => message.text), [
    "请回答",
    "Group requires a configured decision model for dispatch",
  ]);
  await city.close();
});

test("Decision failures and incomplete answers stop dispatch without implicit fallback", async () => {
  const models = [
    { decision: async () => { throw new Error("decision unavailable"); } },
    { decision: async () => ({ answers: [] }) },
    { decision: async (input) => ({ answers: input.questions.map(({ id }) => ({ question_id: id, value: "true", probability: 0.9 })) }) },
  ];
  for (const model of models) {
    RecordingSession.created = [];
    const city = new City({ name: "test" }).host;
    const agent = new Agent({ id: "known", session_class: RecordingSession });
    city.agents.add(agent);
    const group = new Group({ id: "failure-group", model, members: [agent] });
    city.groups.add(group);
    const session = await group.sessions.create();
    await session.prompt({ query: "请回答" });
    await wait_for_group_idle(session);
    assert.deepEqual(RecordingSession.created, []);
    assert.equal((await session.messages()).at(-1).sender_type, "system");
    await city.close();
  }
});

test("GroupSession publishes messages and member runtime through one event stream", async () => {
  const events = [];
  const city = new City({ name: "test" }).host;
  // 伪会话要像真实 Session 那样发布运行态，不能用 finished 句柄推测运行态。
  class RuntimeSession extends Session {
    subscribe(listener) {
      this.listener = listener;
      return () => { this.listener = undefined; };
    }
    async prompt() {
      const id = `turn-${this.id}`;
      const publish = state => this.listener?.({ variant: "session", type: "runtime", state, active_turn_id: id });
      return { id, finished: new Promise(resolve => setImmediate(() => {
        publish("running");
        publish("idle");
        resolve({ turn_id: id, text: "reply", success: true });
      })) };
    }
  }
  const agent = new Agent({ id: "status-agent", session_class: RuntimeSession });
  city.agents.add(agent);
  const group = new Group({ id: "status-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  const unsubscribe = group_session.subscribe((event) => events.push(event));
  await group_session.prompt({ query: "status" });
  await wait_for_group_idle(group_session);
  unsubscribe();
  const status_events = events.filter((event) => event.type === "status");
  assert.equal(status_events[0].phase, "dispatching");
  assert.equal(typeof status_events[0].message_id, "string");
  const dispatch_event = status_events.find((event) => event.dispatched_member_ids);
  assert.equal(dispatch_event.phase, "dispatched");
  assert.deepEqual(dispatch_event.dispatched_member_ids, ["status-agent"]);
  assert.equal(dispatch_event.message_id, status_events[0].message_id);
  const dispatch_index = status_events.indexOf(dispatch_event);
  const executing_index = status_events.findIndex((event, index) => index > dispatch_index && event.phase === "executing" && event.members[0].running);
  assert.equal(executing_index > dispatch_index, true);
  assert.equal(status_events.slice(0, dispatch_index).some((event) => event.members[0].running), false);
  assert.equal(status_events.at(-1).phase, "idle");
  assert.equal(status_events.at(-1).members[0].running, false);
  await city.close();
});

test("GroupSession 不请求模型生成标题，显式改名仍可持久化", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-title-"));
  let title_calls = 0;
  const title_model = new MockModelClient({
    modelId: "group-title-model",
    doGenerate: async () => { title_calls += 1; return { text: "不应生成" }; },
  });
  const city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new Agent({ id: "title-agent", model: title_model, session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({
    id: "title-group",
    members: [agent],
    dispatch_strategy: test_dispatch_strategy,
  });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "请评审登录流程" });
  await wait_for_group_idle(group_session);
  assert.equal(title_calls, 0);
  assert.deepEqual((await group.sessions.list()).map(({ title, preview_text }) => ({ title, preview_text })), [{
    title: undefined,
    preview_text: "reply:title-agent",
  }]);

  const renamed_title = wait_for_group_title(group_session);
  assert.equal(await group_session.rename("  登录上线检查  "), "登录上线检查");
  assert.equal(await renamed_title, "登录上线检查");
  await group_session.prompt({ query: "继续评审" });
  await wait_for_group_idle(group_session);
  assert.equal(title_calls, 0);
  await city.close();

  const restored_city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new Agent({ id: "title-agent", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "title-group", members: [restored_agent], dispatch_strategy: test_dispatch_strategy });
  restored_city.groups.add(restored_group);
  assert.equal((await restored_group.sessions.list())[0].title, "登录上线检查");
  await restored_city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("Group 成员执行失败时把失败事实写入共享消息", async () => {
  class FailingSession extends Session {
    async prompt() {
      return {
        id: `turn-${this.id}`,
        result: null,
        finished: Promise.resolve({
          turn_id: `turn-${this.id}`,
          text: "",
          success: false,
          error: "模型请求被拒绝",
        }),
      };
    }
  }
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "failing-agent", session_class: FailingSession });
  city.agents.add(agent);
  const group = new Group({ id: "failure-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create();

  await group_session.prompt({ query: "请回答" });
  await wait_for_group_idle(group_session);

  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请回答"],
    ["system", "failing-agent 执行失败：模型请求被拒绝"],
  ]);
  await city.close();
});

test("Group 普通消息只投递一个成员", async () => {
  class RejectingSession extends Session {
    async prompt() {
      throw new Error("成员 Session 不可用");
    }
  }
  RecordingSession.created = [];
  const city = new City({ name: "test" }).host;
  const failing_agent = new Agent({ id: "failing-agent", session_class: RejectingSession });
  const healthy_agent = new Agent({ id: "healthy-agent", session_class: RecordingSession });
  city.agents.add(failing_agent);
  city.agents.add(healthy_agent);
  const group = new Group({ id: "partial-failure-group", members: [failing_agent, healthy_agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create();

  const result = await group_session.prompt({ query: "请共同回答" });
  await wait_for_group_idle(group_session);

  assert.equal(result.success, true);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), []);
  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请共同回答"],
    ["system", "failing-agent 执行失败：成员 Session 不可用"],
  ]);
  await city.close();
});

test("Group 本身不绑定 Workspace，GroupSession 才绑定 Workspace", async () => {
  const city = new City({ name: "test", workspaces: [new Workspace({ id: "project", path: process.cwd() })] }).host;
  const agent = new Agent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "valid", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create({ workspace: city.workspaces.get("project") });
  assert.equal(group_session.workspace_id, "project");
  await city.close();
});

test("Group 成员 Session 使用 Group 的共享 Workspace", async () => {
  RecordingSession.created = [];
  const workspace = new Workspace({ id: "shared-project", path: process.cwd() });
  const city = new City({ name: "test", workspaces: [workspace] }).host;
  const agent = new Agent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "build-team", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const group_session = await group.sessions.create({ workspace });
  await group_session.prompt({ query: "build" });
  await wait_for_group_idle(group_session);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const sessions = await agent.sessions.list({ workspace_id: "shared-project", type: "chat", kind: "group" });
  assert.equal(sessions.items.length, 1);
  assert.deepEqual((({ type, kind, group_id, group_session_id }) => ({ type, kind, group_id, group_session_id }))(sessions.items[0]), { type: "chat", kind: "group", group_id: "build-team", group_session_id: group_session.id });
  assert.equal((await group.sessions.list({ workspace_id: "shared-project" })).length, 1);
  assert.equal((await group.sessions.get(group_session.id, { workspace })).workspace_id, "shared-project");
  await city.close();
});

test("Group 从 City 释放后可以在同一 City 重新装配", async () => {
  const group = new Group({ id: "reattachable-group", members: [new Agent({ id: "reattachable-agent", session_class: RecordingSession })], dispatch_strategy: test_dispatch_strategy });
  const first_city = new City({ name: "test" }).host;
  first_city.agents.add(group.members[0]);
  first_city.groups.add(group);
  await first_city.groups.remove(group.id);

  first_city.groups.add(group);
  await group.sessions.create();
  await first_city.close();
});

test("GroupSession 使用 City Storage 持久化并可恢复", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-session-"));
  const storage = new LocalStorageProvider(root_path);
  const city = new City({ name: "test", storage }).host;
  const agent = new Agent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "persistent-team", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const created = await group.sessions.create();
  await created.prompt({ query: "persist this message" });
  await wait_for_group_idle(created);
  await city.close();

  const restored_city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new Agent({ id: "builder", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "persistent-team", members: [restored_agent], dispatch_strategy: test_dispatch_strategy });
  restored_city.groups.add(restored_group);
  const restored = await restored_group.sessions.get(created.id);
  assert.ok(restored);
  assert.deepEqual((await restored.messages()).map((message) => message.text), [
    "persist this message",
    "reply:builder",
  ]);
  const summaries = await restored_group.sessions.list();
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].id, created.id);
  assert.equal(summaries[0].message_count, 2);
  RecordingSession.created = [];
  await restored.prompt({ query: "reuse member session" });
  await wait_for_group_idle(restored);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["builder"]);
  await restored_city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession 持久化自己的调度 Turn", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-session-"));
  const city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new Agent({ id: "dispatch-member", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "dispatch-session-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const session = await group.sessions.create();

  await session.prompt({ query: "persist dispatch" });
  await wait_for_group_idle(session);

  const turns_path = path.join(
    root_path,
    "groups",
    "dispatch-session-group",
    "sessions",
    encodeURIComponent(session.id),
    "dispatch",
    "turns.jsonl",
  );
  const records = (await fs.readFile(turns_path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const user_records = records.filter((record) => record.trigger === "user");
  assert.deepEqual(user_records.map((record) => record.status), ["queued", "running", "completed"]);
  assert.deepEqual(user_records.at(-1).decision.member_ids, ["dispatch-member"]);
  assert.equal(
    (await session.messages()).find((message) => message.sender_type === "agent").dispatch_id,
    user_records.at(-1).dispatch_id,
  );
  await city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession stop 会中断当前调度且不记录失败消息", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-stop-"));
  let dispatch_started = false;
  let dispatch_aborted = false;
  let dispatch_invocations = 0;
  const strategy = {
    async decide_dispatch({ abort_signal }) {
      dispatch_invocations += 1;
      dispatch_started = true;
      await new Promise((resolve, reject) => {
        const abort = () => {
          dispatch_aborted = true;
          reject(abort_signal.reason);
        };
        if (abort_signal.aborted) abort();
        else abort_signal.addEventListener("abort", abort, { once: true });
      });
      return create_test_decision();
    },
  };
  const city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new Agent({ id: "unused-member", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "dispatch-stop-group", members: [agent], dispatch_strategy: strategy });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "stop dispatch" });
  await session.prompt({ query: "cancel queued dispatch" });
  for (let attempt = 0; attempt < 200 && !dispatch_started; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  await session.stop();

  assert.equal(dispatch_aborted, true);
  assert.equal(dispatch_invocations, 1);
  assert.deepEqual((await session.messages()).map((message) => message.text), [
    "stop dispatch",
    "cancel queued dispatch",
  ]);
  const turns_path = path.join(
    root_path,
    "groups",
    "dispatch-stop-group",
    "sessions",
    encodeURIComponent(session.id),
    "dispatch",
    "turns.jsonl",
  );
  const records = (await fs.readFile(turns_path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const latest_records = new Map(records.map((record) => [record.dispatch_id, record]));
  assert.equal(latest_records.size, 2);
  assert.deepEqual([...latest_records.values()].map((record) => record.status), ["superseded", "stopped"]);
  await city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession 恢复时重新执行中断的用户调度", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-recovery-"));
  let original_abort_signal;
  let original_dispatch_started = false;
  const original_city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const original_agent = new Agent({ id: "recovery-member", session_class: RecordingSession });
  original_city.agents.add(original_agent);
  const original_group = new Group({
    id: "dispatch-recovery-group",
    members: [original_agent],
    dispatch_strategy: {
      async decide_dispatch({ abort_signal }) {
        original_abort_signal = abort_signal;
        original_dispatch_started = true;
        await new Promise((resolve, reject) => {
          abort_signal.addEventListener("abort", () => reject(abort_signal.reason), { once: true });
        });
        return create_test_decision();
      },
    },
  });
  original_city.groups.add(original_group);
  const original_session = await original_group.sessions.create();
  await original_session.prompt({ query: "recover dispatch" });
  for (let attempt = 0; attempt < 200 && !original_dispatch_started; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const restored_city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new Agent({ id: "recovery-member", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({
    id: "dispatch-recovery-group",
    members: [restored_agent],
    dispatch_strategy: test_dispatch_strategy,
  });
  restored_city.groups.add(restored_group);
  const restored_session = await restored_group.sessions.get(original_session.id);
  assert.ok(restored_session);
  await wait_for_group_idle(restored_session);

  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["recovery-member"]);
  assert.deepEqual((await restored_session.messages()).map((message) => message.text), [
    "recover dispatch",
    "reply:recovery-member",
  ]);
  await original_session.stop();
  assert.equal(original_abort_signal.aborted, true);
  await restored_city.close();
  await original_city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

for (const confirmed of [true, false]) {
  test(`恢复${confirmed ? "已完成" : "结果未知"}的群投递时不重复执行成员任务`, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-recovery-"));
    let meta_path, snapshot;
    let calls = 0;
    class Member extends RecordingSession {
      async prompt(input) {
        calls++;
        snapshot = JSON.parse(await fs.readFile(meta_path, "utf8"));
        return super.prompt(input);
      }
    }
    function open() {
      const city = new City({ name: "test", storage: new LocalStorageProvider(root) }).host;
      const agent = new Agent({ id: "member", session_class: Member });
      city.agents.add(agent);
      const model = {
        async decision({ questions }) {
          return { answers: questions.map(({ id }) => ({ question_id: id, value: JSON.parse(id)[0] === "complete" })) };
        },
      };
      const group = new Group({ id: "delivery", members: [agent], model });
      city.groups.add(group);
      return { city, group };
    }
    let runtime = open();
    t.after(async () => {
      await runtime.city.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    const session = await runtime.group.sessions.create();
    const directory = path.join(root, "groups", "delivery", "sessions", encodeURIComponent(session.id));
    meta_path = path.join(directory, "meta.json");
    await session.prompt({ query: "@member", mentions: [{ agent_id: "member", name: "member" }] });
    await wait_for_group_idle(session);
    assert.equal(calls, 1);
    assert.deepEqual(snapshot.delivery.member_ids, ["member"]);
    await runtime.city.close();
    // 还原执行中的元数据，模拟在写回复前或写回复后、提交下一轮前退出。
    const messages_path = path.join(directory, "messages.jsonl");
    if (confirmed) snapshot.message_count++;
    else await fs.writeFile(messages_path, (await fs.readFile(messages_path, "utf8")).split("\n")[0] + "\n");
    await fs.writeFile(meta_path, JSON.stringify(snapshot));
    runtime = open();
    const restored = await runtime.group.sessions.get(session.id);
    if (confirmed) await wait_for_group_idle(restored);
    const meta = JSON.parse(await fs.readFile(meta_path, "utf8"));
    assert.deepEqual(meta.pending_message_ids, []);
    assert.equal(meta.delivery, undefined);
    assert.equal(calls, 1);
    const messages = await restored.messages();
    assert.equal(messages.filter(item => item.sender_type === "agent").length, confirmed ? 1 : 0);
    if (!confirmed) assert.match(messages.at(-1).text, /未重复投递/);
  });
}

test("GroupSession 持久化调度检查点并在收口后清理", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-checkpoint-"));
  const storage = new LocalStorageProvider(root_path);
  let resolve_finished;
  class BlockingSession extends Session {
    async prompt() {
      return {
        id: `turn-${this.id}`,
        result: null,
        finished: new Promise((resolve) => { resolve_finished = resolve; }),
      };
    }
  }
  const city = new City({ name: "test", storage }).host;
  const agent = new Agent({ id: "checkpoint-agent", session_class: BlockingSession });
  city.agents.add(agent);
  const group = new Group({ id: "checkpoint-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "checkpoint" });
  for (let attempt = 0; attempt < 200 && typeof resolve_finished !== "function"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(typeof resolve_finished, "function");
  const meta_path = path.join(root_path, "groups", "checkpoint-group", "sessions", encodeURIComponent(session.id), "meta.json");
  const pending_meta = JSON.parse(await fs.readFile(meta_path, "utf8"));
  assert.equal(pending_meta.pending_message_ids.length, 1);
  resolve_finished({ turn_id: "finished", text: "done", success: true });
  await wait_for_group_idle(session);
  const completed_meta = JSON.parse(await fs.readFile(meta_path, "utf8"));
  assert.deepEqual(completed_meta.pending_message_ids, []);
  await city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession 列表与恢复拒绝 v1 metadata 并保留原始字节", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-metadata-migration-"));
  const group_id = "metadata-migration-group";
  const session_id = "legacy-session";
  const session_path = path.join(root_path, "groups", group_id, "sessions", session_id);
  const meta_path = path.join(session_path, "meta.json");
  await fs.mkdir(session_path, { recursive: true });
  await fs.writeFile(meta_path, `${JSON.stringify({
    v: 1,
    session_id,
    group_id,
    created_at: 1,
    updated_at: 2,
    message_count: 1,
    preview_text: "legacy message",
    pending_message_ids: ["legacy-message", "legacy-message", "", 42],
  }, null, 2)}\n`);

  const city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new Agent({ id: "metadata-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: group_id, members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);

  const original_bytes = await fs.readFile(meta_path);
  await assert.rejects(group.sessions.list(), /group_session_migration_required/);
  await assert.rejects(group.sessions.get(session_id), /group_session_migration_required/);
  await assert.rejects(group.get_session_store().read_session_metadata(session_id), /group_session_migration_required/);
  assert.deepEqual(await fs.readFile(meta_path), original_bytes);
  await city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession 恢复时修复尾部损坏的消息记录", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-tail-"));
  const storage = new LocalStorageProvider(root_path);
  const city = new City({ name: "test", storage }).host;
  const agent = new Agent({ id: "tail-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "tail-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "keep this" });
  await wait_for_group_idle(session);
  await city.close();
  const messages_path = path.join(root_path, "groups", "tail-group", "sessions", encodeURIComponent(session.id), "messages.jsonl");
  await fs.appendFile(messages_path, "{\"id\":\"incomplete");

  const restored_city = new City({ name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new Agent({ id: "tail-agent", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "tail-group", members: [restored_agent], dispatch_strategy: test_dispatch_strategy });
  restored_city.groups.add(restored_group);
  const restored = await restored_group.sessions.get(session.id);
  assert.deepEqual((await restored.messages()).map((message) => message.text), ["keep this", "reply:tail-agent"]);
  await restored_city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession prompt 立即返回并合并未执行的用户输入",  async () => {
  const calls = [];
  class OrderedSession extends Session {
    async prompt(input) {
      calls.push(input.query);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return {
        id: `turn-${this.id}`,
        result: null,
        finished: Promise.resolve({ turn_id: `turn-${this.id}`, text: `reply:${input.query}`, success: true }),
      };
    }
  }
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "ordered", session_class: OrderedSession });
  city.agents.add(agent);
  const group = new Group({ id: "ordered-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const session = await group.sessions.create();
  const first = await session.prompt({ query: "first" });
  const second = await session.prompt({ query: "second" });
  assert.notEqual(first.turn_id, second.turn_id);
  await wait_for_group_idle(session);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /User: first/);
  assert.match(calls[0], /Current message:\nUser: second/);
  assert.deepEqual((await session.messages()).filter((message) => message.sender_type === "user").map((message) => message.text), ["first", "second"]);
  await city.close();
});

test("下一轮成员收到上一轮成员的完整回复",  async () => {
  RecordingSession.created = [];
  const city = new City({ name: "test" }).host;
  const architect = new Agent({ id: "architect", session_class: RecordingSession });
  const reviewer = new Agent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({
    id: "dependency-group",
    members: [architect, reviewer],
    dispatch_strategy: {
      decide_dispatch: ({ trigger, pending_messages }) => trigger === "user"
        ? create_test_decision(["architect"])
        : create_test_decision(pending_messages[0]?.sender_id === "architect" ? ["reviewer"] : []),
    },
  });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "请分析并审查" });
  await wait_for_group_idle(group_session);
  assert.equal(RecordingSession.created.length, 2);
  assert.equal(RecordingSession.created[0].agent_id, "architect");
  assert.equal(RecordingSession.created[1].agent_id, "reviewer");
  assert.match(RecordingSession.created[1].query, /architect: reply:architect/);
  await city.close();
});

test("Dispatch 允许同一成员在不同轮次重复参与",  async () => {
  RecordingSession.created = [];
  const city = new City({ name: "test" }).host;
  const members = ["a", "d", "e", "f"].map((id) => new Agent({ id, session_class: RecordingSession }));
  for (const member of members) city.agents.add(member);
  let round_index = 0;
  const sequence = ["a", "d", "a", "e", "f"];
  const group = new Group({
    id: "repeated-member-group",
    members,
    dispatch_strategy: {
      decide_dispatch: () => create_test_decision(round_index < sequence.length ? [sequence[round_index++]] : []),
    },
  });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "执行多阶段流程" });
  await wait_for_group_idle(group_session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["a", "d", "a", "e", "f"]);
  assert.match(RecordingSession.created[2].query, /d: reply:d/);
  assert.match(RecordingSession.created[4].query, /e: reply:e/);
  await city.close();
});

test("唯一 auto dispatch 等待并合并并发输入批次", async () => {
  const calls = [];
  const auto_batches = [];
  class DelayedSession extends Session {
    async prompt(input) {
      calls.push(input.query);
      const query = input.query.includes("first") ? "first" : "second";
      const delay_ms = query === "first" ? 5 : 25;
      return {
        id: `turn-${this.id}-${query}`,
        result: null,
        finished: new Promise((resolve) => setTimeout(() => resolve({
          turn_id: `turn-${this.id}-${query}`,
          text: `reply:${query}`,
          success: true,
        }), delay_ms)),
      };
    }
  }
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "batch-agent", session_class: DelayedSession });
  city.agents.add(agent);
  const group = new Group({
    id: "batch-group",
    members: [agent],
    dispatch_strategy: {
      decide_dispatch: ({ trigger, pending_messages }) => {
        if (trigger === "auto") {
          auto_batches.push(pending_messages.map((message) => message.text));
          return create_test_decision();
        }
        return create_test_decision(["batch-agent"]);
      },
    },
  });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await Promise.all([
    group_session.prompt({ query: "first" }),
    group_session.prompt({ query: "second" }),
  ]);
  await wait_for_group_idle(group_session, 1500);
  assert.equal(calls.length, 1);
  assert.deepEqual(auto_batches, [["reply:first"]]);
  await city.close();
});

test("成员返回空内容时记录失败且不继续投递下游节点", async () => {
  RecordingSession.created = [];
  class EmptySession extends Session {
    async prompt() {
      RecordingSession.created.push({ agent_id: this.agent_id, query: "architect" });
      return {
        id: `turn-${this.id}`,
        result: null,
        finished: Promise.resolve({ turn_id: `turn-${this.id}`, text: "", success: true }),
      };
    }
  }
  const city = new City({ name: "test" }).host;
  const architect = new Agent({ id: "architect", session_class: EmptySession });
  const reviewer = new Agent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({
    id: "dependency-empty-group",
    members: [architect, reviewer],
    dispatch_strategy: {
      decide_dispatch: ({ trigger }) => create_test_decision(trigger === "user" ? ["architect"] : ["reviewer"]),
    },
  });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "请分析并审查" });
  await wait_for_group_idle(group_session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["architect"]);
  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请分析并审查"],
    ["system", "architect 执行失败：未生成有效回复"],
  ]);
  await city.close();
});

test("auto dispatch 检测重复路由并停止传播", async () => {
  RecordingSession.created = [];
  let auto_calls = 0;
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "loop-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({
    id: "loop-group",
    members: [agent],
    dispatch_strategy: {
      decide_dispatch: () => create_test_decision(["loop-agent"]),
    },
  });
  city.groups.add(group);
  const session = await group.sessions.create();
  const original_messages = await session.messages();
  await session.prompt({ query: "loop" });
  await wait_for_group_idle(session);
  const messages = await session.messages();
  auto_calls = messages.filter((message) => message.sender_type === "agent").length;
  assert.equal(auto_calls, 2);
  assert.match(messages.at(-1).text, /repeated path/);
  assert.equal(original_messages.length, 0);
  await city.close();
});

test("GroupSession stop 会停止正在执行的成员，但已写入的 prompt 保留", async () => {
  const finished = [];
  class StoppableSession extends Session {
    async prompt(input) {
      finished.push(input.query);
      return {
        id: `turn-${this.id}`,
        result: null,
        finished: new Promise((resolve) => {
          this.resolve_finished = resolve;
        }),
      };
    }

    async stop() {
      this.resolve_finished?.({ turn_id: `turn-${this.id}`, text: "", success: false });
      this.resolve_finished = undefined;
      return { stopped: true };
    }
  }
  const city = new City({ name: "test" }).host;
  const agent = new Agent({ id: "stoppable", session_class: StoppableSession });
  city.agents.add(agent);
  const group = new Group({ id: "stoppable-group", members: [agent], dispatch_strategy: test_dispatch_strategy });
  city.groups.add(group);
  const session = await group.sessions.create();
  const first = session.prompt({ query: "first" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const second = session.prompt({ query: "second" });
  await session.stop();
  await Promise.all([first, second]);
  assert.deepEqual(finished.map((query) => query.includes("Current message:\nUser: first")), [true]);
  assert.deepEqual((await session.messages()).filter((message) => message.sender_type === "user").map((message) => message.text), ["first", "second"]);
  await city.close();
});
