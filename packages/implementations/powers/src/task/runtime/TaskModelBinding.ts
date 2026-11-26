/** Task 运行模型解析：每次受理按 Power 配置或执行 Agent 选择模型，不绑定任务定义。 */
import { is_model_reference } from "@downcity/type";
import type { TaskDefinitionV1 } from "../types/Task.js";
import type { TaskModelBinding, TaskModelHost, TaskModelTarget } from "../types/TaskModelBinding.js";

/** 交付与执行目标相同时才允许继承其模型；保持 Task 已有来源规则。 */
export function task_model_target(task: Pick<TaskDefinitionV1, "agent_id" | "workspace_id" | "delivery_session">): TaskModelTarget {
  const delivery_session = task.delivery_session?.agent_id === task.agent_id
    && task.delivery_session.workspace_id === task.workspace_id ? task.delivery_session : undefined;
  return { agent_id: task.agent_id, workspace_id: task.workspace_id, ...(delivery_session ? { delivery_session } : {}) };
}

/** 后台来源缺失必须明确配置；不从当前 Town 账号或模型目录猜测。 */
export function require_task_model(binding: Partial<TaskModelBinding> | undefined): TaskModelBinding {
  if (!is_model_reference(binding?.model)
    || typeof binding.binding_id !== "string" || !binding.binding_id.trim()) {
    throw Object.assign(new Error("Task requires configuration: explicitly confirm an execution model and durable authorization binding"), { code: "task_model_configuration_required" });
  }
  return { model: binding.model, binding_id: binding.binding_id };
}

/** 只在新运行的受理边界解析；后续会话恢复和模型请求沿用该次快照。 */
export async function resolve_task_model(task: TaskDefinitionV1, host?: TaskModelHost, configured?: TaskModelBinding): Promise<TaskModelBinding | undefined> {
  if (task.kind !== "agent") return undefined;
  if (!host) throw Object.assign(new Error("Task requires configuration: host model binding adapter is unavailable"), { code: "task_model_configuration_required" });
  const binding = require_task_model(await host.read(task_model_target(task), configured));
  return { model: { ...binding.model }, binding_id: binding.binding_id };
}
