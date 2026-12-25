/** 工作会话的宿主装配依赖，不属于调用方的委派数据契约。 */
import type { SessionDescriptor, WorkspaceRuntime } from "@downcity/type";
import type { AgentSession } from "./SessionActor.js";
import type { SessionWorkTarget } from "./SessionWork.js";
import type { SessionDelegationCaller, SessionDelegationFailureContext, SessionDelegationStore } from "./SessionDelegation.js";

/** 委派运行时依赖；所有宿主资源都在执行前通过端口解析。 */
export interface SessionDelegationOptions {
  /** Agent 已关入口时暂停后台启动，不取消已接受工作或修改持久化状态。 */
  is_resource_guarded?: () => boolean;
  /** 拥有工作会话和委派记录的 Agent 标识。 */
  agent_id: string;
  /** 当前 Agent 的委派存储。 */
  store: SessionDelegationStore;
  /** 按记录中的项目标识解析工作目录。 */
  resolve_workspace: (workspace_id: string) => Promise<WorkspaceRuntime>;
  /** 按预分配标识创建或恢复同一个子会话；深度由调用方按父会话计算。 */
  ensure_work_session: (
    session_id: string,
    workspace: WorkspaceRuntime,
    delegation_depth?: number,
    /** 运行时生成的子来源，包含不可变父子关系。 */
    child_descriptor?: SessionDescriptor,
  ) => Promise<AgentSession>;
  /** 静态读取已有 Work 身份并拒绝归档，不恢复执行器。 */
  read_work_target: (session_id: string) => Promise<SessionWorkTarget>;
  /** 恢复已有工作会话；只允许继续 Work 来源的会话。 */
  get_work_session: (session_id: string) => Promise<AgentSession>;
  /** 恢复父会话及宿主装配；目标已删除或归档返回空，临时故障抛错以便重试。 */
  get_parent_session: (caller: SessionDelegationCaller) => Promise<AgentSession | undefined>;
  /** 为恢复的子会话完成宿主资源与消息订阅装配。 */
  prepare_session: (session: AgentSession) => Promise<void>;
  /** 报告后台执行或投递失败；记录保留以便恢复重试。 */
  report_error: (delegation_id: string, error: unknown, context?: SessionDelegationFailureContext) => void;
}
