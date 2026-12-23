/** Task 运行模型解析：每次受理按 Block 配置或执行 Agent 选择模型，不绑定任务定义。 */
import { is_model_reference } from "@downcity/type";
import type { TaskDefinitionV1 } from "../types/Task.js";
import type { TaskModelBinding, TaskModelHost } from "../types/TaskModelBinding.js";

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
  const binding = require_task_model(await host.read({ agent_id: task.agent_id, workspace_id: task.workspace_id }, configured));
  return { model: { ...binding.model }, binding_id: binding.binding_id };
}
