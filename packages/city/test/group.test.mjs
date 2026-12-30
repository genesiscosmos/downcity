/** Group 成员自主响应、整轮执行、持久化、恢复与取消回归测试。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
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

// 默认只回应用户输入；针对成员间的协作，各自按可见消息决定是否发言。
class TestAgent extends Agent {
  accepts = ({ incoming }) => incoming.some(message => message.sender_type === "user");

  get decision_model() {
    return {
      decision: async ({ state, questions }, signal) => {
        const value = await this.accepts(JSON.parse(state.text), signal);
        return { answers: [{ question_id: questions[0].id, value }] };
      },
    };
  }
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const architect = new TestAgent({ id: "architect", session_class: RecordingSession });
  const reviewer = new TestAgent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({ id: "delivery", members: [architect, reviewer] });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  const prompt_result = await group_session.prompt({ query: "大家分别 analyze payment" });
  assert.equal(prompt_result.success, true);
  assert.match(prompt_result.turn_id, /^group-turn-/);
  const [user, ...replies] = await wait_for_group_idle(group_session);
  assert.deepEqual(RecordingSession.created.map(entry => entry.agent_id).sort(), ["architect", "reviewer"]);
  assert.deepEqual([user.sender_type, user.sender_id, user.text], ["user", "user", "大家分别 analyze payment"]);
  assert.deepEqual(replies.map(message => [message.sender_type, message.sender_id, message.text]).sort(), [
    ["agent", "architect", "reply:architect"],
    ["agent", "reviewer", "reply:reviewer"],
  ]);
  const architect_sessions = await architect.sessions.list({ type: "chat", kind: "group" });
  assert.equal(architect_sessions.items.length, 1);
  assert.deepEqual((({ type, kind, group_id, group_session_id }) => ({ type, kind, group_id, group_session_id }))(architect_sessions.items[0]), { type: "chat", kind: "group", group_id: "delivery", group_session_id: group_session.id });
  await city.close();
});

test("成员分别判断用户输入和同轮其他成员的公开回复", async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const members = ["architect", "reviewer"].map(id => new TestAgent({ id, session_class: RecordingSession }));
  const calls = [];
  for (const member of members) {
    city.agents.add(member);
    member.accepts = state => {
      calls.push(state);
      return state.incoming[0].sender_type === "user";
    };
  }
  const group = new Group({ id: "decision-group", instruction: "交付可靠的软件变更", members });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "大家评审方案" });
  await wait_for_group_idle(session);
  assert.deepEqual(RecordingSession.created.map(entry => entry.agent_id).sort(), ["architect", "reviewer"]);
  for (const member of members) {
    const decisions = calls.filter(state => state.self.id === member.id);
    const peer = members.find(other => other !== member);
    assert.deepEqual(decisions.map(state => state.incoming.map(message => message.text)), [
      ["大家评审方案"], [`reply:${peer.id}`],
    ]);
    assert.equal(decisions[0].instruction, "交付可靠的软件变更");
    assert.equal(decisions[1].history[0].text, "大家评审方案");
  }
  assert.doesNotMatch(RecordingSession.created[0].query, /Assignment:/);
  await city.close();
});

test("成员拒绝或缺少判断模型时保留用户输入，不指定兜底成员", async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const silent = new TestAgent({ id: "silent", session_class: RecordingSession });
  silent.accepts = () => false;
  const offline = new Agent({ id: "offline", session_class: RecordingSession });
  city.agents.add(silent);
  city.agents.add(offline);
  const group = new Group({ id: "quiet", members: [silent, offline] });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "hello" });
  assert.deepEqual((await wait_for_group_idle(session)).map(message => message.text), ["hello"]);
  assert.deepEqual(RecordingSession.created, []);
  await city.close();
});

test("重复点名只触发一次，未点名的成员仍可独立判断", async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const named = new Agent({ id: "named", session_class: RecordingSession });
  const peer = new TestAgent({ id: "peer", session_class: RecordingSession });
  city.agents.add(named);
  city.agents.add(peer);
  const group = new Group({ id: "mentions", members: [named, peer] });
  city.groups.add(group);
  const session = await group.sessions.create();
  const mention = { agent_id: named.id, name: named.id };
  await session.prompt({ query: "@named @named", mentions: [mention, mention] });
  await wait_for_group_idle(session);
  assert.deepEqual(RecordingSession.created.map(entry => entry.agent_id).sort(), ["named", "peer"]);
  await city.close();
});

test("判断异常和不完整回答只影响对应成员", async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const members = ["error", "incomplete", "healthy"].map(id => new TestAgent({ id, session_class: RecordingSession }));
  members[0].accepts = () => { throw new Error("unavailable"); };
  members[1].accepts = () => undefined;
  for (const member of members) city.agents.add(member);
  const group = new Group({ id: "isolated", members });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "help" });
  assert.deepEqual((await wait_for_group_idle(session)).map(message => message.text), ["help", "reply:healthy"]);
  assert.deepEqual(RecordingSession.created.map(entry => entry.agent_id), ["healthy"]);
  await city.close();
});

test("GroupSession publishes messages and member runtime through one event stream", async () => {
  const events = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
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
  const agent = new TestAgent({ id: "status-agent", session_class: RuntimeSession });
  city.agents.add(agent);
  const group = new Group({ id: "status-group", members: [agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new TestAgent({ id: "title-agent", model: title_model, session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({
    id: "title-group",
    members: [agent],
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

  const restored_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new TestAgent({ id: "title-agent", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "title-group", members: [restored_agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const agent = new TestAgent({ id: "failing-agent", session_class: FailingSession });
  city.agents.add(agent);
  const group = new Group({ id: "failure-group", members: [agent] });
  city.groups.add(group);
  const group_session = await group.sessions.create();

  await group_session.prompt({ query: "请回答" });
  await wait_for_group_idle(group_session);

  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请回答"],
    ["system", "成员回复失败。"],
  ]);
  await city.close();
});

test("只有主动接受的成员收到普通消息", async () => {
  class RejectingSession extends Session {
    async prompt() {
      throw new Error("成员 Session 不可用");
    }
  }
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const failing_agent = new TestAgent({ id: "failing-agent", session_class: RejectingSession });
  const healthy_agent = new TestAgent({ id: "healthy-agent", session_class: RecordingSession });
  healthy_agent.accepts = () => false;
  city.agents.add(failing_agent);
  city.agents.add(healthy_agent);
  const group = new Group({ id: "partial-failure-group", members: [failing_agent, healthy_agent] });
  city.groups.add(group);
  const group_session = await group.sessions.create();

  const result = await group_session.prompt({ query: "请共同回答" });
  await wait_for_group_idle(group_session);

  assert.equal(result.success, true);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), []);
  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请共同回答"],
    ["system", "成员回复失败。"],
  ]);
  await city.close();
});

test("Group 本身不绑定 Workspace，GroupSession 才绑定 Workspace", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test", workspaces: [new Workspace({ id: "project", path: process.cwd() })] }).host;
  const agent = new TestAgent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "valid", members: [agent] });
  city.groups.add(group);
  const group_session = await group.sessions.create({ workspace: city.workspaces.get("project") });
  assert.equal(group_session.workspace_id, "project");
  await city.close();
});

test("Group 成员 Session 使用 Group 的共享 Workspace", async () => {
  RecordingSession.created = [];
  const workspace = new Workspace({ id: "shared-project", path: process.cwd() });
  const city = new City({ downtown: fixture_downtown(), name: "test", workspaces: [workspace] }).host;
  const agent = new TestAgent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "build-team", members: [agent] });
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
  const group = new Group({ id: "reattachable-group", members: [new TestAgent({ id: "reattachable-agent", session_class: RecordingSession })] });
  const first_city = new City({ downtown: fixture_downtown(), name: "test" }).host;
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
  const city = new City({ downtown: fixture_downtown(), name: "test", storage }).host;
  const agent = new TestAgent({ id: "builder", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "persistent-team", members: [agent] });
  city.groups.add(group);
  const created = await group.sessions.create();
  await created.prompt({ query: "persist this message" });
  await wait_for_group_idle(created);
  await city.close();

  const restored_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new TestAgent({ id: "builder", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "persistent-team", members: [restored_agent] });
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

test("GroupSession 持久化成员回复的投递标识", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-session-"));
  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new TestAgent({ id: "dispatch-member", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "dispatch-session-group", members: [agent] });
  city.groups.add(group);
  const session = await group.sessions.create();

  await session.prompt({ query: "persist dispatch" });
  await wait_for_group_idle(session);

  const reply = (await session.messages()).find(message => message.sender_type === "agent");
  assert.ok(reply.dispatch_id);
  const session_id = session.id;
  await city.close();
  const restored_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new TestAgent({ id: agent.id, session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "dispatch-session-group", members: [restored_agent] });
  restored_city.groups.add(restored_group);
  const restored = await restored_group.sessions.get(session_id);
  assert.equal((await restored.messages()).find(message => message.id === reply.id).dispatch_id, reply.dispatch_id);
  await restored_city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession stop 会中断当前调度且不记录失败消息", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-stop-"));
  const decisions = [];
  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new TestAgent({ id: "unused-member", session_class: RecordingSession });
  agent.accepts = async ({ incoming }, signal) => {
    decisions.push({ signal, texts: incoming.map(message => message.text) });
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return false;
  };
  city.agents.add(agent);
  const group = new Group({ id: "dispatch-stop-group", members: [agent] });
  city.groups.add(group);
  const session = await group.sessions.create();
  const inputs = ["stop dispatch", "cancel queued dispatch"];
  for (const [index, query] of inputs.entries()) {
    await session.prompt({ query });
    for (let attempt = 0; attempt < 200 && !decisions[index]; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.deepEqual(decisions[index].texts, inputs.slice(0, index + 1));
  }
  assert.equal(decisions[0].signal.aborted, true);
  assert.equal(decisions[1].signal.aborted, false);
  await session.stop();
  assert.equal(decisions[1].signal.aborted, true);
  assert.equal(decisions.length, 2);
  assert.deepEqual((await session.messages()).map((message) => message.text), [
    "stop dispatch",
    "cancel queued dispatch",
  ]);
  const meta_path = path.join(root_path, "groups", "dispatch-stop-group", "sessions", encodeURIComponent(session.id), "meta.json");
  const metadata = JSON.parse(await fs.readFile(meta_path, "utf8"));
  assert.deepEqual(metadata.pending_message_ids, []);
  assert.equal(metadata.delivery, undefined);
  await city.close();
  await fs.rm(root_path, { recursive: true, force: true });
});

test("GroupSession 恢复时重新执行中断的用户调度", async () => {
  RecordingSession.created = [];
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-group-dispatch-recovery-"));
  let original_abort_signal;
  let original_dispatch_started = false;
  const original_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const original_agent = new TestAgent({ id: "recovery-member", session_class: RecordingSession });
  original_city.agents.add(original_agent);
  const original_group = new Group({
    id: "dispatch-recovery-group",
    members: [original_agent],
  });
  original_agent.accepts = async (_, signal) => {
    original_abort_signal = signal;
    original_dispatch_started = true;
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return false;
  };
  original_city.groups.add(original_group);
  const original_session = await original_group.sessions.create();
  await original_session.prompt({ query: "recover dispatch" });
  for (let attempt = 0; attempt < 200 && !original_dispatch_started; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const restored_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new TestAgent({ id: "recovery-member", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({
    id: "dispatch-recovery-group",
    members: [restored_agent],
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
      const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root) }).host;
      const agent = new TestAgent({ id: "member", session_class: Member });
      city.agents.add(agent);
      const group = new Group({ id: "delivery", members: [agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test", storage }).host;
  const agent = new TestAgent({ id: "checkpoint-agent", session_class: BlockingSession });
  city.agents.add(agent);
  const group = new Group({ id: "checkpoint-group", members: [agent] });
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

  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const agent = new TestAgent({ id: "metadata-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: group_id, members: [agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test", storage }).host;
  const agent = new TestAgent({ id: "tail-agent", session_class: RecordingSession });
  city.agents.add(agent);
  const group = new Group({ id: "tail-group", members: [agent] });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "keep this" });
  await wait_for_group_idle(session);
  await city.close();
  const messages_path = path.join(root_path, "groups", "tail-group", "sessions", encodeURIComponent(session.id), "messages.jsonl");
  await fs.appendFile(messages_path, "{\"id\":\"incomplete");

  const restored_city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root_path) }).host;
  const restored_agent = new TestAgent({ id: "tail-agent", session_class: RecordingSession });
  restored_city.agents.add(restored_agent);
  const restored_group = new Group({ id: "tail-group", members: [restored_agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const agent = new TestAgent({ id: "ordered", session_class: OrderedSession });
  city.agents.add(agent);
  const group = new Group({ id: "ordered-group", members: [agent] });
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const architect = new TestAgent({ id: "architect", session_class: RecordingSession });
  const reviewer = new TestAgent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({
    id: "dependency-group",
    members: [architect, reviewer],
  });
  reviewer.accepts = ({ incoming }) => incoming.some(message => message.sender_id === "architect");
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

test("允许同一成员在不同轮次重复参与",  async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const members = ["a", "d", "e", "f"].map((id) => new TestAgent({ id, session_class: RecordingSession }));
  for (const member of members) city.agents.add(member);
  const [a, d, e, f] = members;
  a.accepts = ({ incoming }) => ["user", "d"].includes(incoming[0].sender_id);
  d.accepts = ({ incoming, history }) => incoming[0].sender_id === "a" && !history.some(item => item.sender_id === "d");
  e.accepts = ({ incoming, history }) => incoming[0].sender_id === "a" && history.some(item => item.sender_id === "d");
  f.accepts = ({ incoming }) => incoming[0].sender_id === "e";
  const group = new Group({ id: "repeated-member-group", members });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "执行多阶段流程" });
  await wait_for_group_idle(group_session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["a", "d", "a", "e", "f"]);
  assert.match(RecordingSession.created[2].query, /d: reply:d/);
  assert.match(RecordingSession.created[4].query, /e: reply:e/);
  await city.close();
});

test("成员合并并发用户输入且自身回复不触发判断", async () => {
  const calls = [];
  const batches = [];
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const agent = new TestAgent({ id: "batch-agent", session_class: DelayedSession });
  city.agents.add(agent);
  agent.accepts = ({ incoming }) => {
    batches.push(incoming.map(message => message.text));
    return true;
  };
  const group = new Group({ id: "batch-group", members: [agent] });
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await Promise.all([
    group_session.prompt({ query: "first" }),
    group_session.prompt({ query: "second" }),
  ]);
  await wait_for_group_idle(group_session, 1500);
  assert.equal(calls.length, 1);
  assert.deepEqual(batches, [["first", "second"]]);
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const architect = new TestAgent({ id: "architect", session_class: EmptySession });
  const reviewer = new TestAgent({ id: "reviewer", session_class: RecordingSession });
  city.agents.add(architect);
  city.agents.add(reviewer);
  const group = new Group({
    id: "dependency-empty-group",
    members: [architect, reviewer],
  });
  reviewer.accepts = ({ incoming }) => incoming.some(message => message.sender_id === "architect");
  city.groups.add(group);
  const group_session = await group.sessions.create();
  await group_session.prompt({ query: "请分析并审查" });
  await wait_for_group_idle(group_session);
  assert.deepEqual(RecordingSession.created.map((entry) => entry.agent_id), ["architect"]);
  assert.deepEqual((await group_session.messages()).map((message) => [message.sender_type, message.text]), [
    ["user", "请分析并审查"],
    ["system", "成员回复失败。"],
  ]);
  await city.close();
});

test("成员反复相互回应时遇到重复路径静默停止", async () => {
  RecordingSession.created = [];
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const a = new TestAgent({ id: "a", session_class: RecordingSession });
  const b = new TestAgent({ id: "b", session_class: RecordingSession });
  a.accepts = () => true;
  b.accepts = ({ incoming }) => incoming[0].sender_id === "a";
  city.agents.add(a);
  city.agents.add(b);
  const group = new Group({ id: "loop", members: [a, b] });
  city.groups.add(group);
  const session = await group.sessions.create();
  await session.prompt({ query: "loop" });
  const messages = await wait_for_group_idle(session);
  assert.deepEqual(messages.map(message => message.text), ["loop", "reply:a", "reply:b", "reply:a"]);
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
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const agent = new TestAgent({ id: "stoppable", session_class: StoppableSession });
  city.agents.add(agent);
  const group = new Group({ id: "stoppable-group", members: [agent] });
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

test("Group isolates parallel public previews and retries only the failed member once", async (t) => {
  const prompts = [], events = [], retries = [];
  const binding = { message_id: "private-message", error_part_id: "private-error" };
  class MemberSession extends Session {
    async prompt({ on_public_text }) {
      prompts.push(this.agent_id);
      on_public_text(this.agent_id);
      const success = this.agent_id === "writer";
      return { id: "private-turn", finished: Promise.resolve({ turn_id: "private-turn", success,
        text: "private-commentary", error: "private-diagnostic" }) };
    }
    async status() { return { model_retry: { ...binding, status: "ready" } }; }
    async messages() { return { items: [{ role: "agent", turn_id: "private-turn", message_id: binding.message_id,
      current_error: { part_id: binding.error_part_id } }] }; }
    async retry_model_step(input) {
      retries.push([this.agent_id, input]);
      return { accepted: true, result: { turn_id: "private-turn", success: true, text: "fixed" } };
    }
  }
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  t.after(() => city.close());
  const members = ["writer", "reviewer"].map(id => new TestAgent({ id, session_class: MemberSession }));
  for (const member of members) city.agents.add(member);
  const group = new Group({ id: "public-replies", members });
  city.groups.add(group);
  const session = await group.sessions.create();
  session.subscribe(event => { events.push(event); });
  await session.prompt({ query: "大家一起回答" });
  const records = await wait_for_group_idle(session);
  const previews = events.filter(event => event.type === "preview" && event.body);
  assert.equal(new Set(previews.map(event => event.message_id)).size, 2);
  for (const event of previews) {
    const final = records.find(record => record.id === event.message_id);
    assert.ok(final.body.revision > event.body.revision);
    assert.equal(final.body.message_id, final.id);
    assert.equal(final.body.state, "done");
  }
  assert.equal(records.find(record => record.sender_id === "writer").text, "writer");
  const failure = records.find(record => record.failure);
  assert.equal(group.sessions.can_retry_member(session.id, failure.id), true);
  const attempts = await Promise.allSettled([session.retry_member(failure.id), session.retry_member(failure.id)]);
  assert.equal(attempts.filter(item => item.status === "fulfilled").length, 1);
  assert.deepEqual(retries, [["reviewer", binding]]);
  assert.deepEqual(prompts.sort(), ["reviewer", "writer"]);
  assert.equal(group.sessions.can_retry_member(session.id, failure.id), false);
  const page = await group.get_session_store().session(session.id).list_messages_page({ limit: 4 });
  assert.equal(page.messages.length, 4);
  assert.equal(page.messages.at(-1).retry_of, failure.id);
  assert.doesNotMatch(JSON.stringify([events, page]), /private-/);
});
