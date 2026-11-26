/** Task 生成与草稿预览共用的单次模型选择；业务输入不参与模型来源选择。 */
import type { PowerLifecycleContext } from "@downcity/city/power";
import type { TaskModelHost } from "../types/TaskModelBinding.js";
import { read_power_model_configuration } from "../../shared/PowerModelSelection.js";

/** 优先使用 Power 配置，否则使用明确来源 Agent；不从全局设置补选模型。 */
export async function resolve_task_analysis_model(context: PowerLifecycleContext, host: TaskModelHost | undefined, agent_id?: string) {
  const configured = read_power_model_configuration(context.config.get());
  const binding = configured ?? (agent_id && await host?.read({ agent_id, workspace_id: "" }));
  if (!binding || !context.town) throw new Error("请选择来源 Agent 或在 Task 设置中配置模型");
  return context.town.models.client(binding.model, { binding_id: binding.binding_id });
}
