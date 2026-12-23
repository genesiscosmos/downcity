/**
 * TaskRunnerSession：task runner 的 session 装配模块。
 *
 * 关键点（中文）
 * - 负责通过宿主 Agent 的 Session 集合创建 task session。
 * - canonical Message 只由执行 Agent 的 Session 存储持有。
 * - 这些能力与任务编排逻辑解耦后，task 主流程会更聚焦于状态流转。
 * - 当前只有 api 执行模式。
 */

import { randomUUID } from "node:crypto";
import type { BlockContext, BlockLifecycleContext, BlockSessionHandle, BlockStorage } from "@downcity/city/block";
import { SESSION_KIND_TASK, SESSION_TYPE_WORK } from "@downcity/type";
import type { TaskSessionRuntimePort } from "@/task/types/TaskRunner.js";
import type { TaskDefinitionV1, TaskDeliverySession } from "@/task/types/Task.js";
import { require_task_model } from "./TaskModelBinding.js";
import { authorize_task_run, authorize_task_session, TASK_EXECUTION_PROFILE } from "./TaskSessionAuthorization.js";

/**
 * 构建 task 专用 Session 运行时。
 *
 * 关键点（中文）
 * - Executor、Block tools 与 system blocks 来自宿主 Agent；TaskBlock 按 Session 来源排除自身。
 * - 执行器和模拟评审器负责本次运行，可通过 Session Block 咨询或委派。
 * - run 目录仍保留 task 专用调试消息，宿主 Session 保存实际执行历史。
 */
export async function createTaskSessionRuntimePort(params: {
  /** 受理时固定的完整任务模型基线。 */
  task: TaskDefinitionV1;
  /** 可信会话创建端口，创建前已保存运行授权，恢复时沿用同一快照。 */
  session_host?: Pick<BlockLifecycleContext["system"], "create_agent_session">;
  context: BlockContext;
  /** Task 运行记录所属的 TaskBlock 生命周期级存储。 */
  storage: BlockStorage;
  runDirAbs: string;
  runSessionId: string;
  userSimulatorSessionId: string;
  delivery_session?: TaskDeliverySession;
}): Promise<TaskSessionRuntimePort> {
  const { context, runSessionId, userSimulatorSessionId } = params;
  require_task_model(params.task);
  const session_host = params.session_host;
  if (!session_host) throw new Error("Task execution requires the trusted Session host");
  const run_id = randomUUID();
  // profile.resolve 在创建期间执行，因此必须先保存运行快照，再创建执行与评审会话。
  await authorize_task_run(params.storage, params.task, run_id);
  const create_session = async (role: "executor" | "reviewer") => {
    const created = await session_host.create_agent_session({
      agent_id: params.task.agent_id, workspace_id: params.task.workspace_id, inherit_workspace: false,
      type: SESSION_TYPE_WORK, kind: SESSION_KIND_TASK,
      execution_profile_id: TASK_EXECUTION_PROFILE.id, execution_profile_version: TASK_EXECUTION_PROFILE.version,
      creation_key: `task:${run_id}:${role}`,
    });
    // 可信创建只记录 Workspace 范围；通过当前 Agent 句柄恢复真实项目资源后才能执行。
    const session = await context.agent.sessions.get(created.session_id, SESSION_TYPE_WORK);
    await authorize_task_session(params.storage, params.task, session.id);
    return session;
  };
  const task_session = await create_session("executor");
  const user_simulator_session = await create_session("reviewer");
  const sessions_by_alias = new Map<string, BlockSessionHandle>([
    [runSessionId, context.agent.sessions.runtime(task_session.id, SESSION_TYPE_WORK)],
    [userSimulatorSessionId, context.agent.sessions.runtime(user_simulator_session.id, SESSION_TYPE_WORK)],
  ]);
  return {
    get_session(session_id: string): BlockSessionHandle {
      const key = String(session_id || "").trim();
      const session = sessions_by_alias.get(key);
      if (!session) throw new Error(`Task session "${key}" is not registered`);
      return session;
    },
  };
}
