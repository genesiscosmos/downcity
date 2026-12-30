/** Block 单实例宿主 actions 与凭据边界测试。 */

import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MessengerBlock } from "@downcity/blocks/messenger";
import { SkillsBlock } from "@downcity/blocks/skills";
import { TaskBlock } from "@downcity/blocks/task";
import { InteractionBlock } from "../../../city/bin/city/block/builtin/interaction/InteractionBlock.js";
import { InboxResponse, InboxStore } from "../bin/notification/renderer/InboxStore.js";
import { open_inbox_entry } from "../bin/notification/renderer/InboxContext.js";
import { inbox_entries } from "../bin/notification/renderer/InboxEntries.js";
import { createTaskDefinition } from "../bin/task/Action.js";
import { TaskDefinitionRepository } from "../bin/task/runtime/TaskDefinitionRepository.js";
import { TaskExecutionCoordinator } from "../bin/task/runtime/TaskExecutionCoordinator.js";
import { LocalStorageProvider, City, Agent, Workspace } from "@downcity/city";
import { AskQuestionsTool } from "@downcity/agent/tools";
import { MockModelClient } from "../../../agent/scripts/ModelClientMock.mjs";

/** 启动 Skills Block，并注入测试 Workspace。 */
async function start_skills_block(data_root_path, workspace_path) {
  const actions = new Map();
  await new SkillsBlock().initialize({
    abort_signal: new AbortController().signal,
    block: {
      id: "skills",
      action(action) { actions.set(action.id, action); },
      config_action() {},
    },
    config: { get: () => ({}), set: async () => {} },
    storage: { path: data_root_path, files: {} },
    data_root_path,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
    notifications: { publish: async () => {} },
    system: {
      async list_workspaces() {
        return [{ workspace_id: "test", name: "Test", workspace_path }];
      },
      async invoke_agent_block() { return {}; },
      async append_agent_session_message() {},
      async open_external() {},
      async show_item_in_folder() {},
      async write_clipboard_text() {},
    },
  });
  return actions;
}

/** 启动 Task Block，并记录对指定 Agent 执行范围的调用。 */
async function start_task_block(options = {}) {
  const actions = new Map();
  const invocations = [];
  const data_path = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-task-host-actions-"));
  const task_scope = new LocalStorageProvider(data_path).open_scope(["blocks", "task", "data", "shared"]);
  const storage = { path: task_scope.root_path, files: task_scope.files };
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const created = await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: "task-agent",
    request: {
      title: "daily-report",
      body: "汇总今天的进展",
      when: "@manual",
      schedule: "enabled",
      kind: "agent",
      review: false,
      workspace_id: "workspace-b",
    },
    delivery_session: {
      agent_id: "task-agent",
      workspace_id: "workspace-b",
      session_id: "daily-report",
      type: "work",
    },
  });
  const run_path = path.join(storage.path, "tasks", created.task_id, "20260901-080000-000");
  fs.mkdirSync(run_path, { recursive: true });
  fs.writeFileSync(path.join(run_path, "output.md"), "# Task Output\n日报正文\n");
  fs.writeFileSync(path.join(run_path, "run.json"), JSON.stringify({
    v: 1,
    taskId: created.task_id,
    timestamp: "20260901-080000-000",
    executionId: "daily-report:1",
    agent_id: "task-agent",
    workspace_id: "workspace-b",
    trigger: { type: "manual" },
    status: "success",
    executionStatus: "success",
    resultStatus: "valid",
    dialogueRounds: 1,
    userSimulatorSatisfied: true,
    startedAt: 1_788_246_000_000,
    endedAt: 1_788_246_001_000,
  }));
  const block = new TaskBlock();
  await block.initialize({
    abort_signal: new AbortController().signal,
    block: {
      id: "task",
      action(action) { actions.set(action.id, action); },
      config_action() {},
    },
    logger: {
      log: async () => {},
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
    storage,
    notifications: {
      publish: async () => {},
      dismiss: options.dismiss_notification || (async () => {}),
    },
    system: {
      async list_agents() {
        return options.agents || [
          { agent_id: "task-agent", name: "Task Agent" },
          { agent_id: "empty-task-agent", name: "Empty Task Agent" },
          { agent_id: "chat-agent", name: "Chat Agent" },
        ];
      },
      async list_workspaces() {
        return options.workspaces || [
          { workspace_id: "workspace-a", name: "Workspace A", workspace_path: "/workspace-a" },
          { workspace_id: "workspace-b", name: "Workspace B", workspace_path: "/workspace-b" },
        ];
      },
      async invoke_agent_block(input) {
        invocations.push(input);
        return { success: true, data: { accepted: true } };
      },
      async append_agent_session_message() {},
      async open_external() {},
      async show_item_in_folder() {},
      async write_clipboard_text() {},
    },
  });
  return {
    block,
    actions,
    invocations,
    storage,
    cleanup: async () => {
      await block.dispose();
      fs.rmSync(data_path, { recursive: true, force: true });
    },
  };
}

/** 用临时 City 注册实际宿主入口；账号始终禁用，不连接外部平台。 */
async function start_messenger_block(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downcity-messenger-'));
  const configs = new Map();
  const messenger = new MessengerBlock();
  const city = new City({
    downtown: fixture_downtown(),
    name: 'test', storage: new LocalStorageProvider(root), blocks: [messenger],
    block_host: { channel_instances: new WeakSet([messenger]), config: id => ({
      path: root,
      get: () => structuredClone(configs.get(id) ?? {}),
      set: async value => { configs.set(id, structuredClone(value)); },
    }) },
  }).host;
  t.after(async () => {
    try { await city.close(); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  await city.blocks.settled();
  return { invoke: (action, input = {}) => city.blocks.invoke('messenger', `accounts.${action}`, input), configs };
}

const telegram_account = { provider: 'telegram', account_id: 'telegram-main', name: 'Main', enabled: false };

test('Messenger Block 读取配置时不泄漏账号凭据', async t => {
  const { invoke } = await start_messenger_block(t);
  await invoke('create', { ...telegram_account, bot_token: 'fixture-token' });
  await invoke('create', { provider: 'feishu', account_id: 'feishu-main', name: 'Backup', enabled: false, app_id: 'fixture-app', app_secret: 'fixture-secret' });
  const snapshot = await invoke('snapshot');
  assert.doesNotMatch(JSON.stringify(snapshot), /fixture-token|fixture-secret|bot_token|app_secret/);
  assert.deepEqual(snapshot.accounts.map(account => account.credential_configured), [true, true]);
});

test('Messenger Block 保存时为空的凭据输入会保留已有凭据', async t => {
  const { invoke, configs } = await start_messenger_block(t);
  await invoke('create', { ...telegram_account, bot_token: 'kept-secret' });
  const result = await invoke('update', { ...telegram_account, name: 'Renamed', bot_token: '' });
  assert.equal(configs.get('messenger').accounts[0].bot_token, 'kept-secret');
  assert.equal(result.name, 'Renamed');
  assert.equal(result.credential_configured, true);
  assert.equal('bot_token' in result, false);
  assert.equal((await invoke('snapshot')).accounts[0].credential_configured, true);
});

test('Messenger Block 拒绝没有凭据的新账号', async t => {
  const { invoke } = await start_messenger_block(t);
  await assert.rejects(invoke('create', telegram_account), /token/i);
  assert.deepEqual((await invoke('snapshot')).accounts, []);
});

test("Skills Block 共享浏览与受限的项目读取，不暴露关联操作", async () => {
  const base_path = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-skill-main-"));
  const workspace_path = path.join(base_path, "workspace");
  const home_path = path.join(base_path, "home");
  const home_skill_path = path.join(home_path, ".agents", "skills", "home-demo");
  fs.mkdirSync(home_skill_path, { recursive: true });
  fs.writeFileSync(path.join(home_skill_path, "SKILL.md"), "---\nname: Home Demo\ndescription: Home example\n---\n\n# Home Demo\n");
  // Skill 的用户目录来源读取真实 HOME，因此本用例内固定它，并在结束时恢复。
  const previous_home = process.env.HOME;
  process.env.HOME = home_path;
  try {
    const actions = await start_skills_block(base_path, workspace_path);

    const before = await actions.get("skills.snapshot").run();
    assert.equal("agents" in before, false);
    assert.equal(before.available.find(item => item.id === "home-demo").source, "home");
    assert.equal(actions.has("skills.link"), false);
    assert.equal(actions.has("skills.remove"), false);
    // 聊天文件入口按发现根核对 ID/path；home 来源无需先关联，项目来源必须属于登记 Workspace。
    const home_read = await actions.get("skills.read").run({ skill_id: "home-demo", expected_path: path.join(home_skill_path, "SKILL.md") });
    assert.equal(home_read.success, true);
    assert.match(home_read.content, /# Home Demo/u);
    const project_skill_path = path.join(workspace_path, ".agents", "skills", "project-demo", "SKILL.md");
    fs.mkdirSync(path.dirname(project_skill_path), { recursive: true });
    fs.writeFileSync(project_skill_path, "---\nname: Project Demo\ndescription: Project example\n---\n\n# Project Demo\n");
    const project_read = await actions.get("skills.read").run({ skill_id: "project-demo", workspace_id: "test", expected_path: project_skill_path });
    assert.equal(project_read.success, true);
    assert.match(project_read.content, /# Project Demo/u);
    const unregistered_read = await actions.get("skills.read").run({ skill_id: "project-demo", workspace_id: "unknown", expected_path: project_skill_path });
    assert.equal(unregistered_read.success, false);
    const mismatched_read = await actions.get("skills.read").run({ skill_id: "home-demo", expected_path: project_skill_path });
    assert.equal(mismatched_read.success, false);
    const outside_path = path.join(base_path, "private.txt");
    fs.writeFileSync(outside_path, "not a Skill");
    const outside_read = await actions.get("skills.read").run({ skill_id: "home-demo", expected_path: outside_path });
    assert.equal(outside_read.success, false);
  } finally {
    if (previous_home === undefined) delete process.env.HOME;
    else process.env.HOME = previous_home;
    fs.rmSync(base_path, { recursive: true, force: true });
  }
});

test("Task Block 返回统一 Task 列表和可选执行目标", async () => {
  const { actions, invocations, cleanup } = await start_task_block();
  try {
    const snapshot = await actions.get("tasks.snapshot").run();
    assert.deepEqual(snapshot.tasks, [{
      task_id: snapshot.tasks[0].task_id,
      title: "daily-report",
      body: "汇总今天的进展",
      when: "@manual",
      schedule: "enabled",
      kind: "agent",
      review: false,
      agent_id: "task-agent",
      workspace_id: "workspace-b",
      delivery_session: {
        agent_id: "task-agent",
        workspace_id: "workspace-b",
        session_id: "daily-report",
        type: "work",
      },
      last_run_at: "20260901-080000-000",
    }]);
    assert.deepEqual(snapshot.agents, [
      { agent_id: "task-agent", name: "Task Agent" },
      { agent_id: "empty-task-agent", name: "Empty Task Agent" },
      { agent_id: "chat-agent", name: "Chat Agent" },
    ]);
    assert.deepEqual(snapshot.workspaces, [
    { workspace_id: "workspace-a", name: "Workspace A" },
    { workspace_id: "workspace-b", name: "Workspace B" },
  ]);
    assert.deepEqual(invocations, []);
  } finally {
    await cleanup();
  }
});

test("Task 宿主不再注册执行、计划写入和删除入口", async () => {
  const { actions, invocations, cleanup } = await start_task_block();
  try {
    for (const name of ["tasks.run", "tasks.status", "tasks.create", "tasks.update", "tasks.delete", "workspace.run", "workspace.save", "workspace.reconcile", "generate"]) assert.equal(actions.has(name), false, name);
    assert.deepEqual(invocations, []);
  } finally { await cleanup(); }
});

test("Task Block 直接从统一 Store 读取执行记录与详情", async () => {
  const { actions, invocations, cleanup } = await start_task_block();
  const context = {
    task_title: "daily-report",
  };

  try {
    const history = await actions.get("tasks.history").run(context);
    assert.equal(history.runs[0].status, "success");
    const detail = await actions.get("tasks.run_detail").run({
      ...context,
      timestamp: "20260901-080000-000",
    });
    assert.equal(detail.run.output, "日报正文");
    assert.deepEqual(invocations, []);
  } finally {
    await cleanup();
  }
});

test("Task Block 保留目标失效的 Task，宿主不可删除", async () => {
  const { actions, cleanup } = await start_task_block({
    agents: [{ agent_id: "another-agent", name: "Another Agent" }],
    workspaces: [{ workspace_id: "workspace-a", name: "Workspace A", workspace_path: "/workspace-a" }],
  });
  try {
    const snapshot = await actions.get("tasks.snapshot").run();
    assert.equal(snapshot.tasks[0].agent_id, "task-agent");
    assert.equal(snapshot.tasks[0].workspace_id, "workspace-b");
    assert.equal(actions.has("tasks.delete"), false);
  } finally {
    await cleanup();
  }
});

test("Task Block 报告但不删除损坏定义", async () => {
  const { actions, storage, cleanup } = await start_task_block();
  const invalid_task_path = path.join(storage.path, "tasks", "broken-task");
  try {
    fs.mkdirSync(invalid_task_path, { recursive: true });
    fs.writeFileSync(path.join(invalid_task_path, "task.toml"), "invalid task definition");

    const snapshot = await actions.get("tasks.snapshot").run();
    assert.equal(snapshot.tasks.some((task) => task.title === "daily-report"), true);
    assert.deepEqual(snapshot.issues.map((issue) => issue.task_id), ["broken-task"]);
    assert.equal(actions.has("tasks.invalid.delete"), false);
    assert.equal(fs.readFileSync(path.join(invalid_task_path, "task.toml"), "utf8"), "invalid task definition");
  } finally {
    await cleanup();
  }
});

test("Inbox仅管理通知阅读状态，响应回到原Interaction且通知重投幂等", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-notification-"));
  const scope = new LocalStorageProvider(root).open_scope(["notification"]);
  const actions = new Map();
  const block = new InteractionBlock(new Map()).definition;
  let receiver;
  const session_id = "00000000-0000-4000-8000-000000000001";
  let pending = [{ type: "work", kind: "task", reference: { session_type: "work", session_id, turn_id: "t", interaction_id: "i" },
    can_respond: true, interaction: { status: "pending", request: { title: "Question", created_at: 1 } } }];
  const target = { kind: "agent_session", agent_id: "a", type: "work", session_id, session_kind: "work" };
  let offline = false;
  let group_removed = false;
  let session_archived = false;
  let session_title = "Inbox 标题检查";
  let responded;
  const context = {
    storage: { path: scope.root_path, files: scope.files },
    block: { action: (action) => actions.set(action.id, action) },
    logger: { warn() {} },
    system: {
      register_notification_receiver: (value) => { receiver = value; return () => { receiver = undefined; }; },
      list_agents: async () => [{ agent_id: "a", name: "Agent" }],
      resolve_notification_targets: async (references) => references.map(reference => ({
        target: reference,
        title: reference.kind === "agent_session" ? session_title : reference.kind === "group_session" ? "群聊标题检查" : undefined,
        availability: reference.kind === "block" ? "available" : reference.kind === "group_session" && group_removed ? "removed"
          : reference.kind === "agent_session" && offline ? "unknown" : reference.kind === "agent_session" && session_archived ? "archived" : "available",
      })),
      list_agent_interactions: async () => { if (offline) throw new Error("offline"); return pending; },
      respond_agent_interaction: async (input) => { responded = input; pending = []; return { status: "resolved" }; },
    },
  };
  try {
    await block.initialize(context);
    assert.deepEqual(Object.keys(block.actions ?? {}), []);
    const source = { source_kind: "block", block_id: "task", agent_id: "a" };
    const input = { topic_key: "task:one", kind: "update", scope: "inbox", outcome: "success", title: "Done", body: "result" };
    await receiver.publish(source, input);
    const first = await actions.get("interaction.list").run({});
    assert.equal(first.items.length, 1);
    assert.equal(first.interactions.length, 1);
    assert.equal(first.badge_count, 1);
    assert.equal(first.pending_request_count, 1);
    assert.equal(first.unread_update_count, 1);
    assert.equal(first.unread_failure_count, 0);
    assert.equal(first.notifications.length, 2);
    assert.equal(first.interactions[0].target.session_kind, "task");
    assert.equal(first.interactions[0].session_title, session_title);
    assert.equal(first.notifications.find((item) => item.kind === "request").title, session_title);
    assert.equal(inbox_entries(first, "pending")[0].title, session_title);
    assert.equal(first.interactions[0].interaction.interaction.request.title, "Question");
    assert.equal(first.items[0].title, "Done"); // Task 标题不被 Session 投影替换。
    const saved_path = path.join(scope.root_path, "notifications.json");
    const before_query = fs.readFileSync(saved_path, "utf8");
    const query_mtime = fs.statSync(saved_path).mtimeMs;
    await actions.get("interaction.list").run({});
    assert.equal(fs.readFileSync(saved_path, "utf8"), before_query);
    assert.equal(fs.statSync(saved_path).mtimeMs, query_mtime);
    pending = [{ ...pending[0], kind: undefined }];
    receiver.interactions_changed();
    const unidentified = await actions.get("interaction.list").run({});
    assert.equal(unidentified.interactions.length, 1);
    assert.equal(unidentified.interactions[0].availability, "unknown");
    assert.equal(unidentified.interactions[0].target, undefined);
    assert.equal(unidentified.badge_count, 1);
    await actions.get("interaction.view").run({ view_id: "window", target, visible: true });
    assert.equal((await actions.get("interaction.list").run({})).interactions.length, 1);
    await actions.get("interaction.read").run({ notification_id: first.items[0].notification_id, created_at: first.items[0].created_at });
    await receiver.publish(source, input);
    const read = await actions.get("interaction.list").run({});
    assert.equal(read.items.length, 1);
    assert.equal(read.items[0].read, true);
    assert.equal(read.interactions.length, 1);
    assert.equal(read.badge_count, 1);
    assert.equal(read.unread_update_count, 0);
    offline = true;
    receiver.sources_changed();
    const unknown = await actions.get("interaction.list").run({});
    assert.deepEqual(unknown.unavailable_agents, ["a"]);
    assert.equal(unknown.badge_count, 0);
    assert.equal(unknown.interactions.length, 1);
    offline = false;
    await actions.get("interaction.refresh").run({});
    const recovered = await actions.get("interaction.list").run({});
    assert.deepEqual(recovered.unavailable_agents, []);
    assert.ok(recovered.revision > unknown.revision);
    const request = { agent_id: "a", reference: pending[0].reference, response: { type: "question", outcome: "resolved", payload: { answers: [] } } };
    await actions.get("interaction.respond").run(request);
    assert.deepEqual(responded, request);
    const resolved = await actions.get("interaction.list").run({});
    assert.equal(resolved.interactions.length, 0);
    assert.equal(resolved.agent_names.a, "Agent");
    assert.equal(inbox_entries(resolved, "updates")[0].source, "Agent");
    block.dispose();
    await block.initialize(context);
    assert.equal((await actions.get("interaction.list").run({})).items[0].read, true);
    await receiver.publish(source, { ...input, body: "changed", outcome: "failure", event_id: "run-2" });
    const changed = await actions.get("interaction.list").run({});
    assert.equal(changed.badge_count, 1);
    assert.equal(changed.unread_failure_count, 1);
    assert.equal(changed.items[0].notification_id, first.items[0].notification_id);
    assert.equal(changed.items[0].outcome, "failure");
    assert.equal(changed.items[0].title, "Done");
    await actions.get("interaction.read").run({ notification_id: first.items[0].notification_id, created_at: first.items[0].created_at });
    assert.equal((await actions.get("interaction.list").run({})).badge_count, 1);
    await receiver.dismiss(source, { topic_key: input.topic_key });
    assert.equal((await actions.get("interaction.list").run({})).items.length, 0);
    const commit = async (origin, id = "done") => await block.session_hooks.effect["session.turn_committed"][0]({
      context: { agent: { id: "a" }, session: origin },
      value: { completion_id: id, session_id: origin.type === "chat" ? chat_target.session_id : session_id, status: "completed", result: { text: "Result" } },
    });
    for (const kind of ["task", "memory", "channel", "group"]) await commit({ type: "work", kind });
    await commit({ type: "work", kind: "work", delegation_depth: 2 });
    assert.equal((await actions.get("interaction.list").run({})).items.length, 0);
    await commit({ type: "work", kind: "work", delegation_depth: 1 });
    await commit({ type: "work", kind: "work", delegation_depth: 1 });
    assert.equal((await actions.get("interaction.list").run({})).unread_update_count, 1);
    await block.observe_view("window", target);
    assert.equal((await actions.get("interaction.list").run({})).unread_update_count, 0);
    await block.observe_view("window");
    await commit({ type: "work", kind: "work", delegation_depth: 1 }, "another-turn-same-result");
    const renewed = await actions.get("interaction.list").run({});
    assert.equal(renewed.items.length, 1);
    assert.equal(renewed.unread_update_count, 1);
    assert.equal(renewed.badge_count, 0);
    assert.equal(renewed.items[0].title, session_title);
    assert.equal(renewed.items[0].body, "Result");
    const before_rename = fs.readFileSync(saved_path, "utf8");
    session_title = "重命名后的会话";
    receiver.sources_changed();
    const renamed = await actions.get("interaction.list").run({});
    assert.equal(renamed.items[0].title, session_title);
    assert.equal(renamed.items[0].created_at, renewed.items[0].created_at);
    assert.equal(renamed.items[0].read, renewed.items[0].read);
    assert.equal(fs.readFileSync(saved_path, "utf8"), before_rename);
    session_title = " ";
    receiver.sources_changed();
    assert.equal((await actions.get("interaction.list").run({})).items[0].title, "未命名会话");
    session_title = "重命名后的会话";
    receiver.sources_changed();
    await block.observe_view("window", target);
    const chat_target = { ...target, type: "chat", session_kind: "desktop", session_id: "00000000-0000-4000-8000-000000000002" };
    receiver.sources_changed();
    await commit({ type: "chat", kind: "desktop" }, "agent-complete");
    const chat_reply = await actions.get("interaction.list").run({});
    assert.equal(chat_reply.items.length, 2);
    assert.equal(chat_reply.badge_count, 0);
    assert.equal(chat_reply.unread_update_count, 0);
    assert.equal(inbox_entries(chat_reply, "updates").length, 1);
    assert.equal(chat_reply.notifications[0].scope, "session");
    await commit({ type: "chat", kind: "desktop" }, "next-turn");
    assert.equal((await actions.get("interaction.list").run({})).items.length, 2);
    await block.observe_view("window", chat_target);
    const failure = { type: "group_event", group_id: "g", session_id: "gs", event: { type: "status", phase: "failed", turn_id: "gt", members: [] } };
    await receiver.fact_changed(failure);
    await receiver.fact_changed(failure);
    assert.equal((await actions.get("interaction.list").run({})).items.find((item) => item.source_kind === "group").title, "群聊标题检查");
    assert.equal((await actions.get("interaction.list").run({})).badge_count, 1);
    await receiver.fact_changed({ ...failure, event: { ...failure.event, phase: "idle" } });
    assert.equal((await actions.get("interaction.list").run({})).badge_count, 1);
    group_removed = true; receiver.sources_changed();
    const removed_group = await actions.get("interaction.list").run({});
    assert.equal(removed_group.badge_count, 1);
    assert.equal(removed_group.items.find((item) => item.source_kind === "group").availability, "removed");
    session_archived = true; receiver.sources_changed();
    const archived = await actions.get("interaction.list").run({});
    assert.equal(archived.items.find((item) => item.target.kind === "agent_session" && item.target.type === "work").availability, "archived");
    const archived_bytes = fs.readFileSync(saved_path, "utf8");
    await actions.get("interaction.list").run({});
    assert.equal(fs.readFileSync(saved_path, "utf8"), archived_bytes);
    receiver.sources_changed();
    assert.equal((await actions.get("interaction.list").run({})).items.length, 3);

    // 用户操作只针对点击时的普通 Inbox 更新版本；恶意传入 Interaction 或 session 也无效。
    session_archived = false;
    pending = ["question", "approval", "private"].map((type) => ({
      type: "work", kind: "work", can_respond: true,
      reference: { session_type: "work", session_id, turn_id: "t", interaction_id: type },
      interaction: { status: "pending", request: { type, title: type, created_at: 1 } },
    }));
    receiver.interactions_changed();
    await block.observe_view("window");
    await commit({ type: "chat", kind: "desktop" }, "unread-session-reply");
    await receiver.publish(source, { ...input, event_id: "run-3" });
    await receiver.publish(source, { ...input, topic_key: "info", outcome: "info", event_id: "info-1" });
    const visible = await actions.get("interaction.list").run({});
    assert.equal(visible.pending_request_count, 3);
    assert.equal(visible.unread_update_count, 3);
    assert.equal(visible.unread_failure_count, 1);
    assert.equal(visible.badge_count, 4);
    const references = visible.items.map(({ notification_id, created_at }) => ({ notification_id, created_at }));
    const request_references = visible.notifications.filter((item) => item.kind === "request")
      .map(({ notification_id, created_at }) => ({ notification_id, created_at }));
    const task_version = visible.items.find((item) => item.topic_key === input.topic_key);
    await receiver.publish(source, { ...input, outcome: "failure", event_id: "run-4" });
    await receiver.publish(source, { ...input, topic_key: "late", event_id: "late-1" });
    const read_result = await actions.get("interaction.read_updates").run({ updates: [...references, ...request_references] });
    assert.equal(read_result.snapshot.unread_update_count, 2);
    assert.equal(read_result.snapshot.unread_failure_count, 1);
    assert.equal(read_result.snapshot.badge_count, 4);
    assert.equal(read_result.snapshot.items.find((item) => item.scope === "session").read, false);
    await actions.get("interaction.clear_update").run({ notification_id: task_version.notification_id, created_at: task_version.created_at });
    await actions.get("interaction.clear_read_updates").run({ updates: [...references, ...request_references] });
    const remaining = await actions.get("interaction.list").run({});
    assert.equal(remaining.items.length, 3); // session 回复、新 Task 版本、点击后出现的事项。
    assert.equal(remaining.interactions.length, 3);
    assert.deepEqual(pending.map((item) => item.interaction.status), ["pending", "pending", "pending"]);
    assert.deepEqual(responded, request);
    const current_task = remaining.items.find((item) => item.topic_key === input.topic_key);
    const current_reference = { notification_id: current_task.notification_id, created_at: current_task.created_at };
    await actions.get("interaction.clear_read_updates").run({ updates: [current_reference] });
    assert.equal((await actions.get("interaction.list").run({})).items.length, 3); // 仍未读，不能被清除已读吞掉。
    await actions.get("interaction.read_updates").run({ updates: [current_reference] });
    await receiver.publish(source, { ...input, outcome: "failure", event_id: "run-5" });
    await actions.get("interaction.clear_read_updates").run({ updates: [current_reference] });
    const next_task = (await actions.get("interaction.list").run({})).items.find((item) => item.topic_key === input.topic_key);
    assert.equal(next_task.read, false);
    const next_reference = { notification_id: next_task.notification_id, created_at: next_task.created_at };
    await actions.get("interaction.clear_update").run(next_reference);
    assert.equal((await actions.get("interaction.list").run({})).items.length, 2);
    const original_now = Date.now;
    try {
      Date.now = () => next_task.created_at; // 清除后同一毫秒重发仍不能复用旧版本。
      await receiver.publish(source, { ...input, outcome: "failure", event_id: "run-6" });
    } finally { Date.now = original_now; }
    await actions.get("interaction.clear_update").run(next_reference);
    const reappeared = await actions.get("interaction.list").run({});
    assert.equal(reappeared.items.length, 3);
    assert.ok(reappeared.items.find((item) => item.topic_key === input.topic_key).created_at > next_task.created_at);
    assert.equal(reappeared.pending_request_count, 3);
    assert.equal(reappeared.unread_failure_count, 1);
    // 单条清除 session 和原 Interaction 引用同样无效。
    for (const update of [references.find((item) => item.notification_id === chat_reply.items.find((item) => item.scope === "session").notification_id), ...request_references]) {
      await actions.get("interaction.clear_update").run(update);
    }
    assert.equal((await actions.get("interaction.list").run({})).items.length, 3);
  } finally { block.dispose(); await scope.files.dispose?.(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("Inbox首页与详情共享查询，多个标签的草稿、提交与关闭确认独立，旧快照不能回退已读", async () => {
  const pending = (id) => ({ agent_id: "a", agent_name: "Agent", interaction: { can_respond: true,
    reference: { session_type: "work", session_id: "s", turn_id: "t", interaction_id: id },
    interaction: { status: "pending", request: { title: id, type: "question", payload: { questions: [] }, created_at: 1 } },
  } });
  const snapshot = { revision: 1, pending_request_count: 2, unread_update_count: 1, unread_failure_count: 0, badge_count: 2,
    interactions: [pending("first"), pending("second")], notifications: [],
    items: [{ notification_id: "update", title: "完成", scope: "inbox", block_id: "notification", created_at: 2, read: false }],
    unavailable_agents: [], unavailable_groups: [], agent_names: { a: "程序员" } };
  const read_snapshot = { ...snapshot, storage_revision: 2, revision: 2, pending_request_count: 1, unread_update_count: 0, badge_count: 1,
    interactions: [pending("first")], items: [{ ...snapshot.items[0], read: true }] };
  let calls = 0;
  let resolve;
  let resolve_action;
  let fail_action = false;
  const invoked = [];
  const gateway = { invoke: async (action, input) => {
    invoked.push({ action, input });
    if (action !== "interaction.page") {
      if (fail_action) throw new Error("write failed");
      return await new Promise((accept) => { resolve_action = accept; });
    }
    calls++;
    return await new Promise((accept) => { resolve = accept; });
  } };
  const store = new InboxStore();
  const release_list = store.attach(gateway);
  const release_view = store.attach(gateway);
  try {
    store.invalidate(0);
    store.invalidate(0);
    assert.equal(calls, 1);
    resolve(structuredClone(snapshot));
    await new Promise((accept) => setImmediate(accept));
    assert.equal(calls, 1);
    const [first, second] = inbox_entries(store.get_snapshot().data, "pending");
    const opened = [];
    const ui = { open_view: (view) => opened.push(view), confirm: async () => false };
    open_inbox_entry(ui, first);
    open_inbox_entry(ui, second);
    assert.deepEqual(opened, [first, second].map(({ key, title }) => ({
      view_id: "inbox_entry", resource_key: key, title, input: { entry_key: key },
    })));
    const draft = new InboxResponse();
    const responding = new InboxResponse();
    draft.dirty();
    assert.equal(responding.can_close(ui), true);
    const confirmation = draft.can_close(ui);
    assert.equal(draft.can_close(ui), confirmation);
    assert.equal(await confirmation, false);
    const refreshing = store.refresh();
    const submitting = responding.submit(() => refreshing);
    assert.equal(responding.can_close(ui), false);
    assert.equal(await draft.can_close({ confirm: async () => true }), true);
    const reading = store.mark_read("update", 2);
    resolve_action({ snapshot: read_snapshot });
    await reading;
    resolve(structuredClone(snapshot));
    await submitting;
    assert.equal(responding.get_snapshot(), "handled");
    assert.equal(responding.can_close(ui), true);
    assert.equal(draft.get_snapshot(), "dirty");
    assert.equal(store.get_snapshot().data.interactions.length, 1);
    assert.equal(inbox_entries(store.get_snapshot().data, "pending")[0].source, "程序员");
    assert.equal(store.get_snapshot().data.items[0].read, true);
    assert.equal(store.get_snapshot().data.badge_count, 1);
    assert.equal(store.get_snapshot().data.unread_update_count, 0);
    const clearing = store.update_notifications("clear_read");
    assert.ok(store.get_snapshot().update_action);
    const action_count = invoked.length;
    await store.update_notifications("clear_read");
    assert.equal(invoked.length, action_count);
    assert.deepEqual(invoked.at(-1), { action: "interaction.bulk", input: { operation: "clear_read", storage_revision: 2, page: { filter: "all" } } });
    const cleared_snapshot = { ...read_snapshot, revision: 3, items: [] };
    resolve_action({ snapshot: cleared_snapshot });
    await clearing;
    assert.equal(store.get_snapshot().update_action, undefined);
    assert.equal(store.get_snapshot().data.items.length, 0);
    fail_action = true;
    await store.update_notifications("clear", { key: "old", update: snapshot.items[0] });
    assert.equal(store.get_snapshot().update_error, "write failed");
    assert.equal(store.get_snapshot().data, cleared_snapshot);
    const removed_snapshot = { ...cleared_snapshot, revision: 4, interactions: [] };
    const refresh_removed = store.refresh(); resolve(removed_snapshot); await refresh_removed;
    assert.equal(responding.get_snapshot(), "handled");
    assert.equal(await draft.can_close(ui), false);
    release_list();
    const still_active = store.refresh(); resolve(snapshot); await still_active;
    release_view();
    const final_calls = calls;
    await store.refresh();
    assert.equal(calls, final_calls);
  } finally { release_list(); release_view(); }
});

test("Inbox重连接受新实例的小修订号，拒绝旧实例迟到的写响应", async () => {
  const store = new InboxStore();
  const old = { instance_id: "old", revision: 90, items: [] };
  const current = { instance_id: "current", revision: 1, items: [] };
  let page = old;
  let finish;
  const detach = store.attach({ invoke: async action => action === "interaction.page" ? page
    : new Promise(resolve => { finish = resolve; }) });
  try {
    await store.refresh();
    const reading = store.mark_read("notice", 1);
    page = current;
    await store.refresh();
    assert.equal(store.get_snapshot().data, current);
    finish({ snapshot: { ...old, revision: 91 } });
    await reading;
    assert.equal(store.get_snapshot().data, current);
    page = { ...current, revision: 0 };
    await store.refresh();
    assert.equal(store.get_snapshot().data, current);
  } finally { detach(); }
});

test("Inbox迁移后先筛选再分页，批量操作覆盖未加载页并拒绝过期版本", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-inbox-pages-"));
  const directory = path.join(root, "blocks", "interaction", "data", "shared");
  fs.mkdirSync(directory, { recursive: true });
  const rows = Array.from({ length: 65 }, (_, i) => ({
    notification_id: `n${i}`, block_id: "alerts", topic_key: `topic${i}`, title: "Update",
    body: `Message ${i}`, created_at: i + 1, source_kind: "block",
    target: { kind: "block", block_id: "alerts", route: {} }, scope: "inbox",
    kind: "update", outcome: i === 0 ? "failure" : "info", read: false,
  }));
  fs.writeFileSync(path.join(directory, "notifications.json"), JSON.stringify(rows));
  const open = () => new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root) }).host;
  let city = open();
  const call = (action, input) => city.blocks.invoke("interaction", `interaction.${action}`, input);
  try {
    await city.builtins_ready;
    const first = await call("page", {});
    assert.equal(first.items.length, 30);
    assert.equal(first.items[0].notification_id, "n64");
    assert.equal((await call("page", { cursor: first.next })).items[0].notification_id, "n34");
    assert.deepEqual((await call("page", { filter: "pending" })).items.map(item => item.notification_id), ["n0"]);
    const detail = await call("page", { entry_key: "n3" });
    assert.equal(detail.items.find(item => item.notification_id === "n3").body, "Message 3");
    const input = { operation: "read", page: {}, storage_revision: first.storage_revision };
    const { snapshot } = await call("bulk", input);
    assert.equal(snapshot.read_count, 65);
    assert.equal(snapshot.badge_count, 0);
    await assert.rejects(call("bulk", { ...input, operation: "clear_read" }));
    await city.close();
    city = open();
    await city.builtins_ready;
    const reopened = await call("page", {});
    assert.notEqual(reopened.instance_id, first.instance_id);
    assert.equal(reopened.read_count, 65);
    assert.equal(reopened.unread_update_count, 0);
  } finally { await city.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("Inbox贯通真实Agent提问、原地回答和Work完成更新", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-notification-lifecycle-"));
  let calls = 0;
  const city = new City({ downtown: fixture_downtown(), name: "test", storage: new LocalStorageProvider(root), workspaces: [new Workspace({ id: "project", path: process.cwd() })] }).host;
  const agent = city.agents.add(new Agent({ id: "inbox-agent", tools: { ask_question: AskQuestionsTool }, model: new MockModelClient({ id: "inbox-model", generate: async (call) => {
    if (!call.tools?.length) return { text: "Inbox work" };
    if (++calls === 1) return { content: [{ type: "tool_call", tool_name: "ask_question", tool_call_id: "ask", input: { title: "Audience", questions: [{ question: "Who is the audience?", type: "text" }] } }] };
    return { text: "Report for engineers" };
  } }) }));
  try {
    await city.blocks.settled();
    let changed;
    const requested = new Promise((resolve) => { changed = resolve; });
    const unsubscribe = agent.interactions.subscribe((event) => { if (event.type === "updated" && event.item.interaction.status === "pending") changed(); });
    const session = await agent.sessions.create({ type: "work", kind: "work" });
    session.dispose_title_generation();
    await session.rename("工程师报告");
    const turn = await session.prompt({ query: "Write a report" });
    await requested;
    const pending = await city.blocks.invoke("interaction", "interaction.list", {});
    assert.equal(pending.interactions.length, 1);
    const item = pending.interactions[0];
    assert.equal(item.interaction.kind, "work");
    assert.equal(item.target.session_kind, "work");
    assert.equal(item.session_title, "工程师报告");
    assert.equal(inbox_entries(pending, "pending")[0].title, "工程师报告");
    await city.blocks.invoke("interaction", "interaction.respond", {
      agent_id: item.agent_id, reference: item.interaction.reference,
      response: { type: "question", outcome: "resolved", payload: { answers: [{ question_id: item.interaction.interaction.request.payload.questions[0].question_id, value: "engineers" }] } },
    });
    assert.equal((await turn.finished).success, true);
    await agent.resolve_completions().settle();
    const completed = await city.blocks.invoke("interaction", "interaction.list", {});
    assert.equal(completed.interactions.length, 0);
    assert.equal(completed.items.length, 1);
    assert.equal(completed.items[0].body, "Report for engineers");
    assert.equal(completed.items[0].read, false);
    assert.equal(completed.items[0].outcome, "success");
    assert.equal(completed.items[0].title, "工程师报告");
    await session.rename("报告审核");
    // 目录变化异步交给 Notification；等待该版本而非启动新执行。
    for (let attempt = 0; attempt < 100; attempt++) {
      const snapshot = await city.blocks.invoke("interaction", "interaction.list", {});
      if (snapshot.items[0]?.title === "报告审核") break;
      await new Promise((resolve) => setImmediate(resolve));
    }
    const renamed = await city.blocks.invoke("interaction", "interaction.list", {});
    assert.equal(renamed.items[0].title, "报告审核");
    assert.equal(renamed.items[0].created_at, completed.items[0].created_at);
    assert.equal(renamed.items[0].read, false);
    await agent.sessions.archive({ id: session.id, type: "work" });
    const archived = await city.blocks.invoke("interaction", "interaction.list", {});
    assert.equal(archived.items.length, 1);
    assert.equal(archived.items[0].availability, "archived");
    assert.equal(archived.items[0].body, "Report for engineers");
    assert.equal(archived.unread_update_count, 1);
    assert.equal(archived.badge_count, 0);
    unsubscribe();
    await city.close();
    const reopened = new LocalStorageProvider(root);
    const saved = await reopened.runtime_records(["blocks", "interaction", "data", "shared"]).list("notices")
      .finally(() => reopened.dispose());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].value.read, false);
    assert.equal(fs.existsSync(path.join(root, "blocks", "interaction", "data", "shared", "notifications.json")), false);
  } finally { await city.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
