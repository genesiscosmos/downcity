/** 旧 Task 存储与调度器单元测试；City 集成必须只读历史且不恢复调度。 */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Agent } from "@downcity/agent";
import { City, LocalStorageProvider, MemoryStorageProvider, Workspace } from "@downcity/city";
import { MockModelClient } from "../../../agent/scripts/ModelClientMock.mjs";
import { TaskBlock } from "../bin/task.js";
import {
  createTaskDefinition,
  deleteTaskDefinition,
  list_task_run_history,
  updateTaskDefinition,
} from "../bin/task/Action.js";
import { TaskSchedulerCoordinator } from "../bin/task/Scheduler.js";
import { TaskDefinitionRepository } from "../bin/task/runtime/TaskDefinitionRepository.js";
import { TaskExecutionCoordinator } from "../bin/task/runtime/TaskExecutionCoordinator.js";
import { inspect_task_definitions, listTasks, readTask, resolveTaskIdByTitle } from "../bin/task/runtime/Store.js";

/** 把测试实例包装为 City 持有的统一 Block 注册。 */
function create_task_registration(block) {
  return {
    id: "task",
    title: "Task",
    readme: import.meta.filename,
    has_config: false,
    has_mainview: false,
    block,
  };
}

/** 从 City Storage scope 创建 Task Store 使用的 BlockStorage。 */
function create_block_storage(provider) {
  const scope = provider.open_scope(["blocks", "task", "data", "shared"]);
  return { path: scope.root_path, files: scope.files };
}

/** 创建不会访问文件端口的最小生命周期上下文。 */
function create_lifecycle_context(storage, invocations) {
  return {
    block: { id: "task", action() {}, config_action() {} },
    storage,
    logger: { log: async () => {}, debug() {}, info() {}, warn() {}, error() {} },
    notifications: { publish: async () => {}, dismiss: async () => {} },
    system: {
      list_agents: async () => [],
      list_workspaces: async () => [],
      invoke_agent_block: async (input) => {
        invocations.push(input);
        return { success: true, data: { accepted: true } };
      },
      append_agent_session_message: async () => {},
      open_external: async () => {},
      show_item_in_folder: async () => {},
      write_clipboard_text: async () => {},
    },
  };
}

/** 标题只用于定位测试夹具；运行、调度和路径使用创建后的稳定 ID。 */
async function task_id_for(storage, title) {
  return await resolveTaskIdByTitle({ storage, title });
}

/** 等待异步条件成立，并在超时后给出稳定失败。 */
async function wait_until(predicate, timeout_ms = 6_000) {
  const deadline = Date.now() + timeout_ms;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`condition did not become true within ${timeout_ms} ms`);
}

test("scheduler 从统一 Store 注册全部 Agent/Workspace 的 Task", async () => {
  const data_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-coordinator-"));
  const storage = create_block_storage(new LocalStorageProvider(data_path));
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const definitions = new Map();
  const invocations = [];
  const lifecycle_events = [];
  const engine = {
    register: (definition) => {
      lifecycle_events.push(`register:${definition.id}`);
      definitions.set(definition.id, definition);
    },
    unregister: (id) => definitions.delete(id),
    start: async () => lifecycle_events.push("start"),
    stop: async () => definitions.clear(),
  };
  try {
    await createTaskDefinition({
      definitions: definitions_repository,
      agent_id: "agent-a",
      request: {
        title: "workspace-a-task",
        workspace_id: "workspace-a",
        when: "0 9 * * *",
        schedule: "enabled",
      },
    });
    await createTaskDefinition({
      definitions: definitions_repository,
      agent_id: "agent-b",
      request: {
        title: "workspace-b-task",
        workspace_id: "workspace-b",
        when: "0 10 * * *",
        schedule: "enabled",
      },
    });

    const scheduler = new TaskSchedulerCoordinator(
      create_lifecycle_context(storage, invocations),
      "Asia/Shanghai",
      definitions_repository,
      engine,
    );
    assert.deepEqual(await scheduler.initialize(), {
      tasks_found: 2,
      jobs_scheduled: 2,
      tasks_invalid: 0,
    });
    const id_a = await task_id_for(storage, "workspace-a-task");
    const id_b = await task_id_for(storage, "workspace-b-task");
    assert.deepEqual([...definitions.keys()].sort(), [`task:${id_a}`, `task:${id_b}`].sort());
    assert.deepEqual(lifecycle_events.slice().sort(), [`register:task:${id_a}`, `register:task:${id_b}`, "start"].sort());

    await definitions.get(`task:${id_b}`).execute();
    assert.deepEqual(invocations, [{
      agent_id: "agent-b",
      workspace_id: "workspace-b",
      block_id: "task",
      action_id: "run",
      input: { title: id_b, scheduler_trigger: "cron", expected_when: "0 10 * * *" },
    }]);
    await scheduler.dispose();
  } finally {
    await fs.rm(data_path, { recursive: true, force: true });
  }
});

test("scheduler dispose 会等待已进入的触发回调", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const definitions = new Map();
  let mark_invocation_started;
  const invocation_started = new Promise((resolve) => {
    mark_invocation_started = resolve;
  });
  let release_invocation;
  const invocation_released = new Promise((resolve) => {
    release_invocation = resolve;
  });
  const context = create_lifecycle_context(storage, []);
  context.system.invoke_agent_block = async () => {
    mark_invocation_started();
    await invocation_released;
    return { success: true, data: { accepted: true } };
  };
  await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: "agent-a",
    request: {
      title: "dispose-waits-trigger",
      workspace_id: "workspace-a",
      when: "0 9 * * *",
      schedule: "enabled",
    },
  });
  const scheduler = new TaskSchedulerCoordinator(context, "Asia/Shanghai", definitions_repository, {
    register: (definition) => definitions.set(definition.id, definition),
    unregister: (id) => definitions.delete(id),
    start: async () => {},
    stop: async () => {},
  });
  await scheduler.initialize();

  const triggering = definitions.get(`task:${await task_id_for(storage, "dispose-waits-trigger")}`).execute();
  await invocation_started;
  let disposed = false;
  const disposing = scheduler.dispose().then(() => {
    disposed = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(disposed, false);

  release_invocation();
  await Promise.all([triggering, disposing]);
  assert.equal(disposed, true);
});

test("scheduler dispose 会在配置变更收口后停止 engine", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const lifecycle_events = [];
  let release_operation;
  const operation_released = new Promise((resolve) => {
    release_operation = resolve;
  });
  const scheduler = new TaskSchedulerCoordinator(
    create_lifecycle_context(storage, []),
    "Asia/Shanghai",
    definitions_repository,
    {
      register: () => {},
      unregister: () => {},
      start: async () => {},
      stop: async () => { lifecycle_events.push("stop"); },
    },
  );
  scheduler.operation_chain = operation_released.then(() => {
    lifecycle_events.push("operation");
  });

  const disposing = scheduler.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(lifecycle_events, []);

  release_operation();
  await disposing;
  assert.deepEqual(lifecycle_events, ["operation", "stop"]);
});

test("scheduler stop 失败时仍等待已进入的触发并聚合错误", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  let mark_invocation_started;
  const invocation_started = new Promise((resolve) => {
    mark_invocation_started = resolve;
  });
  let release_invocation;
  const invocation_released = new Promise((resolve) => {
    release_invocation = resolve;
  });
  const context = create_lifecycle_context(storage, []);
  context.system.invoke_agent_block = async () => {
    mark_invocation_started();
    await invocation_released;
    return { success: true, data: { accepted: true } };
  };
  await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: "agent-a",
    request: {
      title: "dispose-error",
      workspace_id: "workspace-a",
      when: "0 9 * * *",
      schedule: "enabled",
    },
  });
  const registered = new Map();
  const scheduler = new TaskSchedulerCoordinator(
    context,
    "Asia/Shanghai",
    definitions_repository,
    {
      register: (definition) => registered.set(definition.id, definition),
      unregister: (id) => registered.delete(id),
      start: async () => {},
      stop: async () => { throw new Error("engine stop failed"); },
    },
  );
  await scheduler.initialize();
  const triggering = registered.get(`task:${await task_id_for(storage, "dispose-error")}`).execute();
  await invocation_started;
  let disposal_finished = false;
  const disposing = scheduler.dispose()
    .then(() => undefined)
    .catch((error) => error)
    .finally(() => { disposal_finished = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(disposal_finished, false);

  release_invocation();
  const error = await disposing;
  await triggering;
  assert.equal(error instanceof AggregateError, true);
  assert.match(String(error.errors[0]), /engine stop failed/u);
});

test("TaskBlock 不向 Agent 暴露执行、调度、写入或删除能力", () => {
  const block = new TaskBlock();
  assert.deepEqual(Object.keys(block.actions).sort(), ["history", "inbox", "list", "run_detail"]);
  assert.equal(block.system, undefined);
});

test("损坏 Task 会明确报告，但不会阻止其他 Task 恢复调度", async () => {
  const data_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-corrupt-"));
  const storage = create_block_storage(new LocalStorageProvider(data_path));
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  try {
    await createTaskDefinition({
      definitions: definitions_repository,
      agent_id: "agent-a",
      request: {
        title: "healthy-definition",
        workspace_id: "workspace-a",
        when: "0 9 * * *",
        schedule: "enabled",
      },
    });
    const missing_directory = path.join(storage.path, "tasks", "missing-definition");
    await fs.mkdir(missing_directory, { recursive: true });
    await assert.rejects(
      () => listTasks(storage),
      /Task definition cannot be read: missing-definition/u,
    );

    await fs.writeFile(path.join(missing_directory, "task.toml"), "not valid task markdown");
    await assert.rejects(
      () => listTasks(storage),
      /Task definition is invalid: missing-definition/u,
    );

    const inspection = await inspect_task_definitions(storage);
    assert.deepEqual(inspection.tasks.map((task) => task.title), ["healthy-definition"]);
    assert.equal(inspection.issues.length, 1);
    assert.equal(inspection.issues[0].task_id, "missing-definition");

    const registered = new Map();
    const scheduler = new TaskSchedulerCoordinator(
      create_lifecycle_context(storage, []),
      "Asia/Shanghai",
      definitions_repository,
      {
        register: (definition) => registered.set(definition.id, definition),
        unregister: (id) => registered.delete(id),
        start: async () => {},
        stop: async () => registered.clear(),
      },
    );
    assert.deepEqual(await scheduler.initialize(), {
      tasks_found: 1,
      jobs_scheduled: 1,
      tasks_invalid: 1,
    });
    assert.deepEqual([...registered.keys()], [`task:${await task_id_for(storage, "healthy-definition")}`]);
    await scheduler.dispose();
  } finally {
    await fs.rm(data_path, { recursive: true, force: true });
  }
});

test("并发创建相同标题时保留两个独立任务身份", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const [first, second] = await Promise.all([
    createTaskDefinition({
      definitions: definitions_repository,
      agent_id: "agent-a",
      request: {
        title: "same-title",
        workspace_id: "workspace-a",
        when: "@manual",
      },
    }),
    createTaskDefinition({
      definitions: definitions_repository,
      agent_id: "agent-b",
      request: {
        title: "same-title",
        workspace_id: "workspace-b",
        when: "@manual",
      },
    }),
  ]);

  assert.equal(first.success, true);
  assert.equal(second.success, true);
  assert.notEqual(first.task_id, second.task_id);
  assert.equal((await readTask({ storage, taskId: first.task_id })).agent_id, "agent-a");
  assert.equal((await readTask({ storage, taskId: second.task_id })).agent_id, "agent-b");
  await assert.rejects(() => task_id_for(storage, "same-title"), /Duplicated task title/);
});

test("运行中的 Task 聚合目录不能被删除", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const executions = new TaskExecutionCoordinator();
  const definitions_repository = new TaskDefinitionRepository(storage, executions);
  await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: "agent-a",
    request: {
      title: "running-task",
      workspace_id: "workspace-a",
      when: "@manual",
    },
  });
  let release_execution;
  const execution_released = new Promise((resolve) => {
    release_execution = resolve;
  });
  assert.equal(executions.start(await task_id_for(storage, "running-task"), async () => await execution_released), true);

  const blocked = await deleteTaskDefinition({
    definitions: definitions_repository,
    request: { title: "running-task" },
  });
  assert.equal(blocked.success, false);
  assert.match(blocked.error, /is running and cannot be deleted/u);

  release_execution();
  await executions.settle();
  const deleted = await deleteTaskDefinition({
    definitions: definitions_repository,
    request: { title: "running-task" },
  });
  assert.equal(deleted.success, true);
});

test("one-shot 完成时保留触发期间提交的最新定义", async () => {
  const storage = create_block_storage(new MemoryStorageProvider());
  const definitions_repository = new TaskDefinitionRepository(
    storage,
    new TaskExecutionCoordinator(),
  );
  const planned_time = new Date(Date.now() + 30).toISOString();
  const when = `time:${planned_time}`;
  await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: "agent-a",
    request: {
      title: "one-shot-latest",
      body: "before body",
      workspace_id: "workspace-a",
      when,
      schedule: "enabled",
    },
  });
  const registered = new Map();
  const context = create_lifecycle_context(storage, []);
  context.system.invoke_agent_block = async () => {
    const updated = await updateTaskDefinition({
      definitions: definitions_repository,
      request: {
        title: "one-shot-latest",
        body: "after body",
      },
    });
    assert.equal(updated.success, true);
    return { success: true, data: { accepted: true } };
  };
  const scheduler = new TaskSchedulerCoordinator(
    context,
    "Asia/Shanghai",
    definitions_repository,
    {
      register: (definition) => registered.set(definition.id, definition),
      unregister: (id) => registered.delete(id),
      start: async () => {},
      stop: async () => {},
    },
  );
  await scheduler.initialize();
  await new Promise((resolve) => setTimeout(resolve, 40));
  await registered.get(`task-time:${await task_id_for(storage, "one-shot-latest")}`).execute();

  const current = await readTask({ storage, taskId: await task_id_for(storage, "one-shot-latest") });
  assert.equal(current.body, "after body");
  assert.equal(current.when, "@manual");
  assert.equal(current.schedule, "paused");
  await scheduler.dispose();
});

test("City 启动保留 enabled 定义，不注册或补跑旧计划", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-recovery-"));
  const city_data_path = path.join(root_path, "city-data");
  const storage_provider = new LocalStorageProvider(city_data_path);
  const task_storage = create_block_storage(storage_provider);
  const definitions_repository = new TaskDefinitionRepository(
    task_storage,
    new TaskExecutionCoordinator(),
  );
  const workspace = new Workspace({
    id: "recovery-workspace",
    path: root_path,
    data_root_path: path.join(root_path, "workspace-data"),
  });
  const agent = new Agent({
    id: "recovery-agent",
    model: new MockModelClient({
      generate: async () => ({ text: "RECOVERED_TASK_RESULT" }),
    }),
  });
  await createTaskDefinition({
    definitions: definitions_repository,
    agent_id: agent.id,
    request: {
      title: "restart-task",
      workspace_id: workspace.id,
      when: "* * * * * *",
      kind: "agent",
      schedule: "enabled",
      body: "直接输出 RECOVERED_TASK_RESULT。",
    },
  });

  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    storage: storage_provider,
    workspaces: [workspace],
    agents: [agent],
  }).host;
  try {
    const task_id = await task_id_for(task_storage, "restart-task");
    const file = path.join(task_storage.path, "tasks", task_id, "task.toml");
    const original = await fs.readFile(file);
    await city.blocks.add(create_task_registration(new TaskBlock()));
    // 跨过至少一个原定触发点。既不能创建 run，也不能把原定义重写为 paused。
    await new Promise(resolve => setTimeout(resolve, 1200));
    assert.deepEqual(await fs.readFile(file), original);
    const history = await list_task_run_history({ storage: task_storage, request: { title: "restart-task" } });
    assert.equal(history.success, true);
    assert.deepEqual(history.runs, []);
  } finally {
    await city.close();
    await fs.rm(root_path, { recursive: true, force: true });
  }
});

test("统一 Store 仍按 Task 的 agent_id 向 Agent 投影", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-agent-view-"));
  const workspace = new Workspace({ id: "shared-workspace", path: root_path });
  const model = new MockModelClient({ generate: async () => ({ text: "ok" }) });
  const agent_a = new Agent({ id: "agent-a", model });
  const agent_b = new Agent({ id: "agent-b", model });
  const provider = new LocalStorageProvider(path.join(root_path, "city-data"));
  await createTaskDefinition({
    definitions: new TaskDefinitionRepository(create_block_storage(provider), new TaskExecutionCoordinator()),
    agent_id: agent_a.id,
    request: { title: "agent-a-task", workspace_id: workspace.id, when: "@manual", kind: "agent", body: "fixture" },
  });
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    storage: provider,
    workspaces: [workspace],
    agents: [agent_a, agent_b],
  }).host;
  try {
    await city.blocks.add(create_task_registration(new TaskBlock()));
    const scope_a = city.blocks.scope({ agent_id: agent_a.id, workspace_id: workspace.id });
    const scope_b = city.blocks.scope({ agent_id: agent_b.id, workspace_id: workspace.id });
    const [list_a, list_b] = await Promise.all([
      scope_a.run_action({ block: "task", action: "list", payload: {} }),
      scope_b.run_action({ block: "task", action: "list", payload: {} }),
    ]);
    assert.deepEqual(list_a.data.tasks.map((task) => task.agent_id), [agent_a.id]);
    assert.deepEqual(list_b.data.tasks, []);
  } finally {
    await city.close();
    await fs.rm(root_path, { recursive: true, force: true });
  }
});

test("Task 定义通过 Storage 文件端口支持 City 默认内存存储", async () => {
  const root_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-task-memory-store-"));
  const workspace = new Workspace({ id: "memory-workspace", path: root_path });
  const agent = new Agent({
    id: "memory-agent",
    model: new MockModelClient({ generate: async () => ({ text: "ok" }) }),
  });
  const provider = new MemoryStorageProvider();
  await createTaskDefinition({
    definitions: new TaskDefinitionRepository(create_block_storage(provider), new TaskExecutionCoordinator()),
    agent_id: agent.id,
    request: { title: "memory-task", workspace_id: workspace.id, when: "@manual", kind: "agent", body: "fixture" },
  });
  const city = new City({
    downtown: fixture_downtown(),
    name: "test",
    storage: provider,
    workspaces: [workspace],
    agents: [agent],
  }).host;
  try {
    await city.blocks.add(create_task_registration(new TaskBlock()));
    const scope = city.blocks.scope({ agent_id: agent.id, workspace_id: workspace.id });
    const listed = await scope.run_action({ block: "task", action: "list", payload: {} });
    assert.deepEqual(listed.data.tasks.map((task) => ({
      title: task.title,
      agent_id: task.agent_id,
      workspace_id: task.workspace_id,
    })), [{
      title: "memory-task",
      agent_id: agent.id,
      workspace_id: workspace.id,
    }]);
  } finally {
    await city.close();
    await fs.rm(root_path, { recursive: true, force: true });
  }
});
