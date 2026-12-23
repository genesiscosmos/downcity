/** Task 运行授权快照：创建会话前保存模型，恢复时固定快照，逐次请求校验 Town 授权。 */
import { z } from "zod";
import { is_model_reference, SESSION_HOOK_POINTS, SESSION_KIND_TASK } from "@downcity/type";
import type { BlockSessionHooks, BlockLifecycleContext, BlockStorage } from "@downcity/city/block";
import type { TaskDefinitionV1 } from "../types/Task.js";
import { require_task_model } from "./TaskModelBinding.js";
import { assert_execution_model } from "../../builtin/ExecutionModelAuthorization.js";

/** Task profile 固定本次运行模型及授权，工具与指令仍沿用执行 Agent。 */
export const TASK_EXECUTION_PROFILE = Object.freeze({ id: "task", version: 2 });

const authorization_schema = z.object({
  agent_id: z.string().min(1), workspace_id: z.string().min(1), task_id: z.string().min(1),
  model: z.custom<import("@downcity/type").ModelReference>(is_model_reference), binding_id: z.string().min(1),
}).strict();

/** 会话 ID 只用于 Task 私有授权索引，不允许任意路径段。 */
function authorization_path(session_id: string): string {
  return `session-authorizations/${z.uuid().parse(session_id)}.json`;
}

/** 为创建与恢复共享同一份运行模型，模型请求另由会话授权回执逐次校验。 */
export async function authorize_task_run(storage: BlockStorage, task: TaskDefinitionV1, run_id: string): Promise<void> {
  const record = authorization_schema.parse({ agent_id: task.agent_id, workspace_id: task.workspace_id, task_id: task.taskId, ...require_task_model(task) });
  await storage.files.ensure_directory("run-authorizations");
  await storage.files.write_file_atomically(`run-authorizations/${z.uuid().parse(run_id)}.json`, JSON.stringify(record));
}

/** 恢复只读取原运行快照；不读取当前 Block 或 Agent 的模型设置。 */
export function register_task_execution_profile(host: BlockLifecycleContext): void {
  host.system.register_execution_profile({
    ...TASK_EXECUTION_PROFILE,
    resolve: async (context) => {
      const run_id = /^task:([0-9a-f-]+):(executor|reviewer)$/u.exec(context.creation_key ?? "")?.[1];
      if (!run_id) throw new Error("Task Session requires a run authorization key");
      const record = authorization_schema.parse(JSON.parse((await host.storage.files.read_file(`run-authorizations/${z.uuid().parse(run_id)}.json`)).toString("utf8")));
      if (record.agent_id !== context.agent_id || record.workspace_id !== context.workspace_id || context.kind !== SESSION_KIND_TASK) throw new Error("Task execution authorization is outside its Agent or Workspace");
      if (!host.town) throw new Error("Task execution requires Town model authorization");
      const model = host.town.models.client(record.model, { binding_id: record.binding_id });
      return { model };
    },
  });
}

/** 在 prompt 前保存会话授权；每次请求检查本轮实际模型和当前 Town 授权。 */
export async function authorize_task_session(storage: BlockStorage, task: TaskDefinitionV1, session_id: string): Promise<void> {
  const baseline = require_task_model(task);
  const record = authorization_schema.parse({ agent_id: task.agent_id, workspace_id: task.workspace_id, task_id: task.taskId, ...baseline });
  await storage.files.ensure_directory("session-authorizations");
  await storage.files.write_file_atomically(authorization_path(session_id), JSON.stringify(record));
}

/** 守卫使用模型请求捕获的身份，不读取 Agent 当前模型来代替本轮实际模型。 */
export function task_execution_hooks(host: () => BlockLifecycleContext): BlockSessionHooks {
  return { guard: { [SESSION_HOOK_POINTS.model_execution]: [async ({ context, value }) => {
    if (context.session?.kind !== SESSION_KIND_TASK) return;
    const current = host();
    const record = authorization_schema.parse(JSON.parse((await current.storage.files.read_file(authorization_path(context.session.id))).toString("utf8")));
    if (record.agent_id !== context.agent.id || record.workspace_id !== context.workspace?.id) throw new Error("Task execution authorization is outside its Agent or Workspace");
    assert_execution_model(record, value, current.town);
  }] } };
}
