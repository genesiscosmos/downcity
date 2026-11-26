/** Task 草稿分析的宿主入口；只返回建议，共用 Power 的模型选择与真实目标目录。 */
import { z } from "zod";
import type { PowerLifecycleContext } from "@downcity/city/power";
import type { TaskAnalyzer } from "../types/TaskPreparation.js";
import type { TaskModelHost } from "../types/TaskModelBinding.js";
import { task_analysis_schema } from "../runtime/TaskPreparationSchema.js";
import { resolve_task_analysis_model } from "../application/TaskAnalysisModel.js";

const analysis_input_schema = z.object({
  text: z.string().trim().min(1).max(24000),
  revision: z.number().int().positive(),
  received_at: z.string(),
  timezone: z.string().min(1),
  agent_id: z.string().optional(),
  planned_at: z.string().optional(),
  previous: task_analysis_schema.optional(),
});

/** Host action 不接受客户端提供的模型或目录，避免草稿绕过配置来源。 */
export function register_task_analysis_actions(context: PowerLifecycleContext, analyze: TaskAnalyzer | undefined, host: TaskModelHost | undefined): void {
  context.power.action({ id: "tasks.analyze", run: async (input) => {
    if (!analyze) throw new Error("任务分析服务不可用");
    const value = analysis_input_schema.parse(input);
    const model = await resolve_task_analysis_model(context, host, value.agent_id);
    const [agents, workspaces] = await Promise.all([context.system.list_agents(), context.system.list_workspaces()]);
    const result = task_analysis_schema.parse(await analyze({ ...value, catalog: {
      agents: agents.map(({ agent_id, name }) => ({ agent_id, name })),
      workspaces: workspaces.map(({ workspace_id, name }) => ({ workspace_id, name })),
    } }, AbortSignal.timeout(60_000), model));
    return JSON.parse(JSON.stringify(result));
  } });
}
