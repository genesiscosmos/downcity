/**
 * Task Block 的宿主管理 actions。
 */

import type { BlockJsonValue, BlockLifecycleContext } from "@downcity/city/block";
import {
  list_task_run_history,
  read_task_run,
} from "@/task/Action.js";
import {
  inspect_task_definitions,
  readTask,
  resolveTaskIdByTitle,
} from "@/task/runtime/Store.js";
import type { TaskRunDetailView } from "@/task/types/TaskCommand.js";
import type {
  TaskMainviewActionInput,
  TaskMainviewHistoryInput,
  TaskMainviewHistorySnapshot,
  TaskMainviewRunDetailInput,
  TaskMainviewRunDetailSnapshot,
  TaskMainviewSnapshot,
} from "@/task/types/TaskMainview.js";
import type { TaskBlockHostRuntime } from "@/task/types/TaskBlockTypes.js";

/** 注册 Task Block 的宿主管理 actions。 */
export function register_task_block_host_actions(
  context: BlockLifecycleContext,
  runtime: TaskBlockHostRuntime,
): void {
  context.block.action({ id: "tasks.snapshot", run: async () => as_json(await create_snapshot(context, runtime)) });
  context.block.action({ id: "tasks.history", run: async (input) => as_json(await read_history(runtime, read_history_input(input))) });
  context.block.action({ id: "tasks.run_detail", run: async (input) => as_json(await read_run_detail(runtime, read_run_detail_input(input))) });

}

/** 读取 TaskBlock 统一 Task 列表与可选执行目标。 */
async function create_snapshot(
  context: BlockLifecycleContext,
  runtime: TaskBlockHostRuntime,
): Promise<TaskMainviewSnapshot> {
  const [agents, workspaces, inspection] = await Promise.all([
    context.system.list_agents(),
    context.system.list_workspaces(),
    inspect_task_definitions(runtime.storage),
  ]);
  return {
    tasks: inspection.tasks.map((task) => ({
      task_id: task.taskId,
      title: task.title,
      ...(task.body ? { body: task.body } : {}),
      when: task.when,
      schedule: task.schedule,
      kind: task.kind,
      review: Boolean(task.review),
      agent_id: task.agent_id,
      workspace_id: task.workspace_id,
      ...(task.delivery_session ? { delivery_session: task.delivery_session } : {}),
      ...(task.last_run_at ? { last_run_at: task.last_run_at } : {}),
    })),
    agents: agents.map((agent) => ({
      agent_id: agent.agent_id,
      name: agent.name,
    })),
    workspaces: workspaces.map((workspace) => ({
      workspace_id: workspace.workspace_id,
      name: workspace.name,
    })),
    issues: inspection.issues,
  };
}

/** 直接从统一 Store 读取一个 Task 的执行记录列表。 */
async function read_history(
  runtime: TaskBlockHostRuntime,
  input: TaskMainviewHistoryInput,
): Promise<TaskMainviewHistorySnapshot> {
  await read_existing_task(runtime.storage, input.task_title);
  const result = await list_task_run_history({
    storage: runtime.storage,
    request: { title: input.task_title },
  });
  if (!result.success) throw new Error(result.error || `读取 ${input.task_title} 的执行记录失败`);
  return { runs: result.runs ?? [] };
}

/** 直接从统一 Store 读取一条 Task 执行详情。 */
async function read_run_detail(
  runtime: TaskBlockHostRuntime,
  input: TaskMainviewRunDetailInput,
): Promise<TaskMainviewRunDetailSnapshot> {
  await read_existing_task(runtime.storage, input.task_title);
  const result = await read_task_run({
    storage: runtime.storage,
    request: { title: input.task_title, timestamp: input.timestamp },
  });
  if (!result.success || !result.run) {
    throw new Error(result.error || `执行记录不存在: ${input.timestamp}`);
  }
  return { run: result.run as TaskRunDetailView };
}

/** 从统一 Store 读取目标 Task，供所有宿主管理入口共享。 */
async function read_existing_task(
  storage: BlockLifecycleContext["storage"],
  task_title: string,
) {
  const task_id = await resolveTaskIdByTitle({ storage, title: task_title });
  return await readTask({ storage, taskId: task_id });
}

/** 读取执行记录列表 action 输入。 */
function read_history_input(input: BlockJsonValue | undefined): TaskMainviewHistoryInput {
  return read_action_input(input);
}

/** 读取执行详情 action 输入。 */
function read_run_detail_input(input: BlockJsonValue | undefined): TaskMainviewRunDetailInput {
  return { ...read_history_input(input), timestamp: read_required_string(read_input_object(input).timestamp, "timestamp") };
}

/** 读取已有 Task 操作输入。 */
function read_action_input(input: BlockJsonValue | undefined): TaskMainviewActionInput {
  const value = read_input_object(input);
  return {
    task_title: read_required_string(value.task_title, "task_title"),
  };
}

/** 将 Block JSON 输入收窄为 object。 */
function read_input_object(input: BlockJsonValue | undefined): Record<string, BlockJsonValue> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Task action input must be an object");
  return input;
}

/** 读取一个必填非空字符串字段。 */
function read_required_string(value: BlockJsonValue | undefined, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required`);
  return value.trim();
}

/** 把结构化协议显式收敛到 Block JSON 边界。 */
function as_json(value: unknown): BlockJsonValue {
  return value as BlockJsonValue;
}
