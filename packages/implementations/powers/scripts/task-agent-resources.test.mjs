/** Task Agent owner 的定向并发回归；仅使用 os.tmpdir 下的独立存储和假宿主。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { LocalStorageProvider } from "@downcity/city";
import { TaskPower } from "../bin/task.js";
import { read_task_agent_references, task_storage_path } from "../bin/task/runtime/TaskAgentReferences.js";
import { TaskAgentResources } from "../bin/task/runtime/TaskAgentResources.js";
import { TaskDefinitionRepository } from "../bin/task/runtime/TaskDefinitionRepository.js";
import { TaskExecutionCoordinator } from "../bin/task/runtime/TaskExecutionCoordinator.js";
import { TaskPreparationCoordinator } from "../bin/task/application/TaskPreparationCoordinator.js";
import { capture_task } from "../bin/task/application/TaskIntakeService.js";
import { runTaskDefinition, updateTaskDefinition } from "../bin/task/Action.js";
import { readTask, writeTask, inspect_task_definitions } from "../bin/task/runtime/Store.js";
import { normalize_task_state } from "../bin/task/runtime/TaskWorkflowModel.js";
import { TaskSchedulerCoordinator } from "../bin/task/Scheduler.js";

/** 每个测试拥有独立目录、Agent 目录事实与可注入的文件延迟。 */
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-owner-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const scope = new LocalStorageProvider(root).open_scope(["powers", "task"]);
  const hooks = {};
  const storage = { path: scope.root_path, files: new Proxy(scope.files, {
    get(target, key) {
      if (hooks[key]) return hooks[key];
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) };
  const agents = new Set(["a", "b", "source", "delivery"]);
  const actions = new Map();
  const context = {
    storage, abort_signal: new AbortController().signal,
    power: { id: "task", action: (action) => actions.set(action.id, action.run), config_action() {} },
    config: { get: () => ({ model: { client: "fixture", id: "model" }, binding_id: "fixture" }) },
    town: { models: { client: () => ({}) } },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    notifications: { publish: async () => {}, dismiss: async () => {} },
    system: {
      list_agents: async () => [...agents].map((agent_id) => ({ agent_id, name: agent_id })),
      list_workspaces: async () => [{ workspace_id: "work", name: "work" }],
      register_execution_profile() {},
      invoke_agent_power: async () => ({ success: true, data: { accepted: true } }),
    },
  };
  const resources = new TaskAgentResources();
  resources.initialize(context);
  const executions = new TaskExecutionCoordinator(() => {}, resources);
  const definitions = new TaskDefinitionRepository(storage, executions);
  const task = (overrides = {}) => ({
    taskId: `task_${randomUUID()}`, title: "fixture", body: "fixture", kind: "agent",
    agent_id: "a", workspace_id: "work", when: "@manual", schedule: "paused",
    workflow: normalize_task_state({ timezone: "Asia/Shanghai" }), taskPath: "", ...overrides,
  });
  return { root, storage, hooks, files: scope.files, agents, context, resources, definitions, executions, task, actions };
}

/** 有界等待仅用于测试故障定位，不让错误交错永久挂起测试进程。 */
async function until(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("fixture timeout")), 3000); })]); }
  finally { clearTimeout(timer); }
}

test("静态离线 reader 在缺失存储时只读且不创建目录", async (t) => {
  const f = await fixture(t);
  const root = path.join(f.root, "offline-never-created");
  assert.deepEqual(await read_task_agent_references(task_storage_path(root), "a"), []);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("TaskPower 注册真实 owner，角色引用来自定义，损坏定义报告 unknown", async (t) => {
  const f = await fixture(t);
  const power = new TaskPower();
  await power.initialize(f.context);
  t.after(() => power.dispose());
  assert.equal(power.agent_resources.id, "task");
  const task = f.task({ source_agent_id: "source", delivery_session: { agent_id: "delivery", workspace_id: null, session_id: "session", type: "chat" } });
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  assert.deepEqual(await power.agent_resources.inspect("a"), [
    { owner: "task", status: "blocked", kind: "task_reference", details: { task_id: task.taskId, roles: ["executor"] } },
  ]);
  assert.deepEqual(await read_task_agent_references(f.storage.path, "a"), [{ kind: "task", task_id: task.taskId }]);
  for (const agent_id of ["source", "delivery"]) {
    assert.deepEqual(await power.agent_resources.inspect(agent_id), []);
    assert.deepEqual(await read_task_agent_references(f.storage.path, agent_id), []);
    f.agents.delete(agent_id);
  }
  await writeTask({ storage: f.storage, taskId: task.taskId, task, overwrite: true });
  await f.files.write_file_atomically(path.join(f.storage.path, "tasks", task.taskId, "task.toml"), "invalid[");
  assert.ok((await power.agent_resources.inspect("b")).some((finding) => finding.status === "unknown"));
});

test("guard 同步关入口、嵌套释放幂等，释放后仍拒绝已删除 Agent 的旧定义", async (t) => {
  const f = await fixture(t);
  const task = f.task();
  const first_guard = f.resources.guard("a");
  await assert.rejects(writeTask({ storage: f.storage, taskId: task.taskId, task }), /guarded/);
  const release_first = await first_guard;
  const release_second = await f.resources.guard("a");
  release_first(); release_first();
  assert.throws(() => f.executions.start(task.taskId, async () => {}, task), /guarded/);
  release_second();
  f.agents.delete("a");
  await assert.rejects(writeTask({ storage: f.storage, taskId: task.taskId, task }), /unavailable Agent: a/);
  assert.equal((await inspect_task_definitions(f.storage)).tasks.length, 0);
});

test("宿主 create 的早期目录快照不能越过删除后的提交检查", async (t) => {
  const f = await fixture(t);
  const power = new TaskPower();
  await power.initialize(f.context);
  t.after(() => power.dispose());
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const list_workspaces = f.context.system.list_workspaces;
  f.context.system.list_workspaces = async () => { entered.resolve(); await resume.promise; return await list_workspaces(); };
  const creating = f.actions.get("tasks.create")({ agent_id: "b", workspace_id: "work", title: "host-create", when: "@manual", kind: "agent", schedule: "paused", body: "work" });
  const rejection = assert.rejects(creating, /unavailable Agent: b/);
  await until(entered.promise);
  const release = await power.agent_resources.guard("b");
  assert.deepEqual(await power.agent_resources.inspect("b"), []);
  f.agents.delete("b");
  release();
  resume.resolve();
  await rejection;
  assert.equal((await inspect_task_definitions(f.storage)).tasks.length, 0);
});

test("宿主 tasks.run 与 workspace.run 关闭入口并保护在途调用", async (t) => {
  const f = await fixture(t);
  const power = new TaskPower();
  await power.initialize(f.context);
  t.after(() => power.dispose());
  const task = f.task();
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  let calls = 0;
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  f.context.system.invoke_agent_power = async () => { calls++; entered.resolve(); await resume.promise; return { success: true, data: { accepted: true } }; };
  const running = f.actions.get("tasks.run")({ task_title: task.taskId });
  await until(entered.promise);
  const release = await power.agent_resources.guard("a");
  assert.ok((await power.agent_resources.inspect("a")).some((finding) => finding.details.state === "scheduling"));
  await assert.rejects(f.actions.get("workspace.run")({ task_id: task.taskId }), /guarded/);
  assert.equal(calls, 1);
  resume.resolve();
  await running;
  release();
});

test("owner 关闭后旧 Store 句柄不能继续写入", async (t) => {
  const f = await fixture(t);
  const task = f.task();
  f.resources.dispose();
  await assert.rejects(writeTask({ storage: f.storage, taskId: task.taskId, task }), /not active/);
  await assert.rejects(f.definitions.mutate(async () => {}), /not active/);
});

test("definitions.mutate 的已有回调报告 busy，guard 不等待宿主锁；排队提交拒绝", async (t) => {
  const f = await fixture(t);
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const active = f.definitions.mutate(async () => { entered.resolve(); await resume.promise; });
  await until(entered.promise);
  const task = f.task();
  const queued = f.definitions.mutate(async (storage) => await writeTask({ storage, taskId: task.taskId, task }));
  const queued_rejection = assert.rejects(queued, /guarded/);
  const release = await until(f.resources.guard("a"));
  assert.ok((await f.resources.inspect("a")).some((finding) => finding.details.state === "mutation"));
  resume.resolve();
  await active;
  await queued_rejection;
  release();
});

test("删除一个 Agent 时其他 Agent 的定义结算与 Scheduler 仍可提交", async (t) => {
  const f = await fixture(t);
  const task = f.task({ agent_id: "b", when: "* * * * *", schedule: "enabled" });
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  const jobs = new Map();
  const engine = { register: (job) => jobs.set(job.id, job), unregister: (id) => jobs.delete(id), start: async () => {}, stop: async () => {} };
  const scheduler = new TaskSchedulerCoordinator(f.context, "Asia/Shanghai", f.definitions, engine);
  await scheduler.initialize();
  t.after(() => scheduler.dispose());
  const release = await f.resources.guard("a");
  await f.definitions.mutate(async (storage) => { task.body = "settled"; await writeTask({ storage, taskId: task.taskId, task, overwrite: true }); });
  let called = false;
  f.context.system.invoke_agent_power = async () => { called = true; return { success: true, data: { accepted: true } }; };
  await [...jobs.values()][0].execute();
  assert.equal(called, true);
  assert.equal((await readTask({ storage: f.storage, taskId: task.taskId })).body, "settled");
  release();
});

test("writeTask 原子写入跨 await 保留占用；扫描期间完成也保留 busy 证据", async (t) => {
  const f = await fixture(t);
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  f.hooks.write_file_atomically = async (...args) => { entered.resolve(); await resume.promise; return await f.files.write_file_atomically(...args); };
  const task = f.task();
  const writing = writeTask({ storage: f.storage, taskId: task.taskId, task });
  await until(entered.promise);
  const release = await f.resources.guard("a");
  const scan_entered = Promise.withResolvers();
  const scan_resume = Promise.withResolvers();
  f.hooks.read_directory = async (...args) => { scan_entered.resolve(); await scan_resume.promise; return await f.files.read_directory(...args); };
  const report = f.resources.inspect("a");
  await until(scan_entered.promise);
  resume.resolve();
  await writing;
  scan_resume.resolve();
  assert.ok((await report).some((finding) => finding.kind === "task_busy" && finding.details.state === "writing"));
  release();
});

test("Agent catalog 检查自身也在写入占用中，读取返回后重查 guard", async (t) => {
  const f = await fixture(t);
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const list_agents = f.context.system.list_agents;
  f.context.system.list_agents = async () => { entered.resolve(); await resume.promise; return await list_agents(); };
  const task = f.task();
  const writing = writeTask({ storage: f.storage, taskId: task.taskId, task });
  const rejection = assert.rejects(writing, /guarded/);
  await until(entered.promise);
  const release = await until(f.resources.guard("a"));
  assert.ok((await f.resources.inspect("a")).some((finding) => finding.details.state === "writing"));
  resume.resolve();
  await rejection;
  release();
});

test("换执行 Agent 的真实 update 入口在提交时复核新目标", async (t) => {
  const f = await fixture(t);
  const task = f.task();
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  const release = await f.resources.guard("b");
  const blocked = await updateTaskDefinition({ definitions: f.definitions, request: { title: task.taskId, agent_id: "b" } });
  assert.equal(blocked.success, false);
  release();
  f.agents.delete("b");
  const missing = await updateTaskDefinition({ definitions: f.definitions, request: { title: task.taskId, agent_id: "b" } });
  assert.equal(missing.success, false);
  assert.match(missing.error, /unavailable Agent: b/);
  assert.equal((await readTask({ storage: f.storage, taskId: task.taskId })).agent_id, "a");
});

test("preparation 长模型占用真实 catalog，删除不等待；旧 catalog 提交复核宿主", async (t) => {
  const f = await fixture(t);
  const captured = await capture_task(f.definitions, { text: "do work", submission_id: randomUUID(), timezone: "Asia/Shanghai" });
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const preparation = new TaskPreparationCoordinator(f.context, f.definitions, async (input) => {
    assert.ok(input.catalog.agents.some((agent) => agent.agent_id === "b"));
    entered.resolve();
    await resume.promise;
    return { title: "prepared", body: "work", kind: "agent", agent_id: "b", workspace_id: "work", when: "@manual", questions: [], assumptions: [] };
  });
  const preparing = preparation.generate(captured.task_id);
  await until(entered.promise);
  const release = await until(f.resources.guard("b"));
  assert.ok((await f.resources.inspect("b")).some((finding) => finding.details.state === "preparing"));
  // 模拟宿主事实变更并释放门禁，验证保留 catalog 的模型结果不能恢复旧引用。
  f.agents.delete("b");
  release();
  resume.resolve();
  await until(preparing);
  await preparation.dispose();
  const task = await readTask({ storage: f.storage, taskId: captured.task_id });
  assert.equal(task.agent_id, "");
  assert.equal(task.preparing.status, "failed");
  assert.match(task.preparing.error, /unavailable Agent: b/);
});

test("真实手动 run 受理入口拒绝 guard，执行占用持续到后台 operation 完成", async (t) => {
  const f = await fixture(t);
  const task = f.task({ kind: "script" });
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  const release = await f.resources.guard("a");
  const result = await runTaskDefinition({ definitions: f.definitions, executions: f.executions, request: { title: task.taskId }, context: { agent: { id: "a" }, workspace: { id: "work" }, logger: f.context.logger }, delivery: { deliver: async () => {} } });
  assert.equal(result.success, false);
  assert.match(result.error, /guarded/);
  release();
  const resume = Promise.withResolvers();
  assert.equal(f.executions.start(task.taskId, async () => { await resume.promise; }, task), true);
  const running_guard = await f.resources.guard("a");
  assert.ok((await f.resources.inspect("a")).some((finding) => finding.details.state === "running"));
  running_guard();
  resume.resolve();
  await f.executions.settle();
  assert.ok(!(await f.resources.inspect("a")).some((finding) => finding.kind === "task_busy"));
});

test("guard 不打断已受理运行的原引用结算，运行期间仍禁止切换到被 guard 的执行者", async (t) => {
  const f = await fixture(t);
  const task = f.task();
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  const resume = Promise.withResolvers();
  f.executions.start(task.taskId, async () => { await resume.promise; }, task);
  const release_a = await f.resources.guard("a");
  const release_b = await f.resources.guard("b");
  task.workflow.progress = "review";
  await f.definitions.mutate(async (storage) => await writeTask({ storage, taskId: task.taskId, task, overwrite: true }));
  assert.equal((await readTask({ storage: f.storage, taskId: task.taskId })).workflow.progress, "review");
  await assert.rejects(writeTask({ storage: f.storage, taskId: task.taskId, task: { ...task, agent_id: "b" }, overwrite: true }), /guarded/);
  assert.ok((await f.resources.inspect("a")).some((finding) => finding.details.state === "running"));
  release_a(); release_b();
  resume.resolve();
  await f.executions.settle();
});

test("Scheduler 的宿主调用持有占用，guard 后新触发不进入宿主", async (t) => {
  const f = await fixture(t);
  const task = f.task({ when: "* * * * *", schedule: "enabled" });
  await writeTask({ storage: f.storage, taskId: task.taskId, task });
  const jobs = new Map();
  const engine = { register: (job) => jobs.set(job.id, job), unregister: (id) => jobs.delete(id), start: async () => {}, stop: async () => {} };
  const scheduler = new TaskSchedulerCoordinator(f.context, "Asia/Shanghai", f.definitions, engine);
  await scheduler.initialize();
  t.after(() => scheduler.dispose());
  let calls = 0;
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  f.context.system.invoke_agent_power = async () => { calls++; entered.resolve(); await resume.promise; return { success: true, data: { accepted: true } }; };
  const job = [...jobs.values()][0];
  const triggering = job.execute();
  await until(entered.promise);
  const release = await until(f.resources.guard("a"));
  assert.ok((await f.resources.inspect("a")).some((finding) => finding.details.state === "scheduling"));
  await job.execute();
  assert.equal(calls, 1);
  resume.resolve();
  await triggering;
  release();
});
