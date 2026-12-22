/**
 * Agent 会话安排与观察其他会话的运行时协议。
 *
 * 职责说明（中文）
 * - 调用会话需要「开一条活、看进展、代答、收回」，这些动作依赖 Session 集合与运行态。
 * - 工具实现只依赖本协议，不接触 AgentSessions 或 Session 内部结构。
 * - 它描述的是「一件活的完整动作」，而不是对 Session 方法逐一转发。
 *
 * 关键点（中文）
 * - 可信调用方可读取同一 City 内目标 Agent 的会话；读取权限不授予控制权。
 */

import type { ListSessionMessagesInput, SessionMessagePage, SessionInteractionResponse, SessionDescriptor } from "@downcity/type";
import type { AgentArchiveSessionResult } from "./SessionTypes.js";
import type { SessionConsultationResult, SessionDelegationCaller, SessionDelegationInput, SessionDelegationMessage, SessionDelegationReceipt } from "./SessionDelegation.js";
import type { SessionCheckDetailToolOutput, SessionCheckListToolOutput } from "@/types/tools/session/SessionTools.js";

/** 宿主提供的读取身份；读取历史无需当前执行轮次。 */
export interface SessionWorkCaller extends SessionDescriptor {
  /** 实际调用方 Agent，不能由模型目标参数替代。 */
  agent_id: string;
  /** 实际调用方 Session 的永久标识。 */
  session_id: string;
  /** 调用方持久绑定的 Workspace；无项目时省略。 */
  workspace_id?: string;
}

/** 从目标存储读取的静态会话身份，授权前不得恢复执行器。 */
export interface SessionWorkTarget extends SessionDescriptor {
  /** 拥有目标存储的 Agent。 */
  agent_id: string;
  /** 目标 Session 永久标识。 */
  id: string;
  /** 目标持久绑定的项目，必须与原创建记录一致。 */
  workspace_id?: string;
}

/** Agent 会话可用的会话工作运行时。 */
export interface SessionWorkContract {
  /** 开一条工作会话并立刻把任务交给它；返回时该会话可能仍在执行。 */
  spawn(input: SessionDelegationInput, caller: SessionDelegationCaller): Promise<SessionDelegationReceipt>;

  /** 向直属工作追加指令，或向已有会话咨询。signal 只取消咨询等待，不停止目标。 */
  input(input: SessionDelegationMessage, caller: SessionDelegationCaller, signal?: AbortSignal): Promise<SessionDelegationReceipt | SessionConsultationResult>;

  /** 分页列出目标 Agent 的活动和归档会话，按最近更新倒序。 */
  list(input: {
    /** 本页最多返回的会话数，默认 20。 */
    limit?: number;
    /** 上一页返回的游标；首次查询省略。 */
    cursor?: string;
  }, caller: SessionWorkCaller): Promise<Omit<SessionCheckListToolOutput, "mode">>;

  /** 读取单条会话的摘要、最近消息与待响应的 Interaction。 */
  read(input: {
    /** 目标会话稳定标识。 */
    session_id: string;
    /** 目标所属分类，明确区分 chat/work 分区。 */
    session_type: "chat" | "work";
    /** 期望读取归档记录；省略仅查询活动状态。 */
    archived?: boolean;
    /** 返回的最近消息条数上限。 */
    limit?: number;
  }, caller: SessionWorkCaller): Promise<SessionCheckDetailToolOutput>;

  /** 读取完整 canonical 历史，不受 Composer compact 检查点截断。 */
  messages(input: ListSessionMessagesInput & {
    /** 目标会话稳定标识。 */
    session_id: string;
    /** 目标所属分类。 */
    session_type: "chat" | "work";
    /** 期望的归档状态；永久 UUID 和 Agent 范围仍需校验。 */
    archived?: boolean;
  }, caller: SessionWorkCaller): Promise<SessionMessagePage>;

  /** 归档空闲会话，由 Session 集合拥有者管理存储与索引。 */
  archive(input: {
    /** 原归档操作UUID；重入不创建新计划。 */ operation_id?: string;
    /** 原根稳定UUID，与计划核对，不授予控制权限。 */ root_session_id?: string;
    /** 目标会话稳定标识。 */
    session_id: string;
  }, caller: SessionDelegationCaller): Promise<AgentArchiveSessionResult>;

  /** 代答某条会话正在等待的用户响应。 */
  reply(input: {
    /** 目标会话稳定标识。 */
    session_id: string;
    /** 待响应的 Interaction 标识。 */
    interaction_id: string;
    /** 与原请求一致的完整结构化响应。 */
    response: SessionInteractionResponse;
  }, caller: SessionDelegationCaller): Promise<void>;

  /** 停止某条会话当前正在执行的 Turn。 */
  stop(input: {
    /** 目标会话稳定标识。 */
    session_id: string;
  }, caller: SessionDelegationCaller): Promise<void>;
}
