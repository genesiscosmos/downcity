/**
 * Session 委派协议：将一次工作与发起会话关联，独立记录执行和结果投递状态。
 * 运行时只依赖存储与 Session 端口，不依赖 Agent、City 或 Desktop。
 */
import type { SessionWorkCaller, SessionWorkTarget } from "./SessionWork.js";
import type { SessionFailurePhase } from "@/types/session/SessionFailure.js";
import type { SessionDescriptor, WorkspaceRuntime } from "@downcity/type";
import type { AgentSession } from "./SessionActor.js";
import type { AgentSessionTurnResult } from "../sdk/AgentSessionTurn.js";

/** 工具运行时提供的发起身份；不允许模型自行指定回传目标。 */
export interface SessionDelegationCaller extends SessionWorkCaller {
  /** 发起调用所属 Turn；用于审计和幂等身份。 */
  turn_id: string;
  /** 当前执行代次；同 Turn 的显式重试使用新标识，恢复沿用已保存标识。 */
  execution_id: string;
  /** 发起调用的模型工具标识；同一调用重试复用原委派。 */
  tool_call_id: string;
}

/** 一次完整委派的持久化快照。 */
export interface SessionDelegationRecord {
  /** 本次输入的稳定委派标识；结果交付按接收会话、子会话和结果轮次另行去重。 */
  delegation_id: string;
  /** 由运行时绑定的发起者身份。 */
  caller: SessionDelegationCaller;
  /** 预先分配的子会话标识，创建中断后仍复用同一会话。 */
  work_session_id: string;
  /** true 表示显式 session.input 补充已有工作，允许进入当前轮次。 */
  followup: boolean;
  /** 子会话的项目 Workspace 标识，恢复时交由宿主解析。 */
  workspace_id: string;
  /** 子会话唯一收到的完整执行指令。 */
  query: string;
  /** 子会话的用户可见标题。 */
  title?: string;
  /** 子执行的实际 Turn 标识，提交成功后写入。 */
  work_turn_id?: string;
  /** 工作执行状态；停止在调用 stop 前持久化。 */
  execution_state: "pending" | "running" | "succeeded" | "failed" | "stopped";
  /** 回传状态；saved 表示原执行不再接收，结果仅保存在委派记录中。 */
  delivery_state: "pending" | "delivered" | "cancelled" | "saved";
  /** 连续失败次数；成功回传后不再重试。 */
  attempt_count: number;
  /** 下一次可重试的绝对时间戳，单位毫秒。 */
  retry_at: number;
  /** 最近一次执行或回传故障的说明。 */
  error?: string;
  /** 子执行结束后的权威结果快照。 */
  result?: AgentSessionTurnResult;
}

/** 委派存储边界，事务实现由具体存储提供。 */
export interface SessionDelegationStore {
  /** 显式恢复时补齐生命周期头，复用同一次遍历返回待处理记录，避免重新读取整个目录。 */
  prepare_lifecycle_evidence?: () => Promise<SessionDelegationRecord[]>;
  /** 按稳定标识读取委派，不存在时返回空。 */
  get(delegation_id: string): Promise<SessionDelegationRecord | undefined>;
  /** 原子创建；同一标识已存在时返回原记录。 */
  create(record: SessionDelegationRecord): Promise<SessionDelegationRecord>;
  /** 在独占锁内根据最新快照更新单条记录。 */
  update(delegation_id: string, mutate: (record: SessionDelegationRecord) => SessionDelegationRecord): Promise<SessionDelegationRecord>;
  /** 读取尚未投递且尚未取消的委派，供恢复及显式停止时核对。 */
  pending(): Promise<SessionDelegationRecord[]>;
  /** 读取全部直接子会话的创建记录；包含已结束和已取消记录。 */
  children(agent_id: string, type: string, session_id: string): Promise<SessionDelegationRecord[]>;
  /** 原子取消父执行代次的后续输入，与创建使用同一事务锁。 */
  cancel_execution(agent_id: string, type: string, session_id: string, turn_id: string, execution_id: string): Promise<void>;
}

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

/** 委派失败的安全关联字段，不携带 query、标题或结果正文。 */
export interface SessionDelegationFailureContext {
  /** 失败所在的固定执行、准备、回传或记录阶段。 */
  phase: SessionFailurePhase;
  /** 回传失败的具体步骤；区分父会话恢复、记录复核、接收异常、等待接收和回执落盘，不记录业务正文。 */
  delivery_step?: "resolve_parent" | "verify_record" | "accept_result" | "wait_receiver" | "save_receipt";
  /** 实际发起委派的 Agent 标识。 */
  parent_agent_id?: string;
  /** 实际发起委派的父会话标识。 */
  parent_session_id?: string;
  /** 实际发起委派的父 Turn 标识。 */
  parent_turn_id?: string;
  /** 被委派的工作会话标识。 */
  work_session_id?: string;
  /** 已接收执行时的工作 Turn 标识；准备失败时可能为空。 */
  work_turn_id?: string;
}

/** 工具调用的完整工作输入。 */
export interface SessionDelegationInput {
  /** 新会话收到的独立工作指令。 */
  query: string;
  /** 显式指定的已登记项目 Workspace 标识。 */
  workspace_id: string;
  /** 工作短标题。 */
  title?: string;
}

/** 向已有会话发出的咨询或工作追加。 */
export interface SessionDelegationMessage {
  /** 目标存储分区；省略时定位 Work。 */
  session_type?: "chat" | "work";
  /** 接收消息的会话标识。 */
  session_id: string;
  /** 新增的要求、材料或反馈。 */
  query: string;
}

/** 非直属会话的咨询结果，由当前工具调用直接接收。 */
export interface SessionConsultationResult {
  /** 实际回答的 Agent。 */
  agent_id: string;
  /** 被询问的已有会话永久标识。 */
  session_id: string;
  /** 目标会话的存储分区。 */
  session_type: "chat" | "work";
  /** 此次咨询在目标会话产生的执行轮次。 */
  turn_id: string;
  /** 本次执行是否正常完成。 */
  success: boolean;
  /** 对方返回的回答，只作为参考资料。 */
  text: string;
  /** 执行失败或停止时的原因。 */
  error?: string;
}

/** 派发后立即返回的稳定关联标识。 */
export interface SessionDelegationReceipt {
  /** 拥有目标工作会话的 Agent 标识。 */
  agent_id: string;
  /** 已创建的工作会话标识。 */
  session_id: string;
  /** Task 的单次运行在当前调用内接收子工作的终态，不再异步唤醒本轮。 */
  result?: AgentSessionTurnResult;
  /** 本次工作的委派标识。 */
  delegation_id: string;
}

/** SessionWork 使用的委派端口。 */
export interface SessionDelegationPort {
  /** 静态核验直接父子关系与原始创建记录，不恢复执行器。 */
  require_child(target: SessionWorkTarget, caller: SessionWorkCaller): Promise<void>;
  /** 保存委派，准备子会话，然后启动后台执行。 */
  spawn(input: SessionDelegationInput, caller: SessionDelegationCaller): Promise<SessionDelegationReceipt>;
  /** 向已有工作会话追加输入，并沿用持久化结果回传机制。 */
  input(input: SessionDelegationMessage, caller: SessionDelegationCaller): Promise<SessionDelegationReceipt>;
  /** 撤销目标子会话未投递的委派，必须先于 Session.stop 调用。 */
  cancel(session_id: string, suppress_delivery?: boolean): Promise<void>;
  /** 返回当前 Agent 内会话的直接子会话标识，供递归停止与归档检查。 */
  children(session_id: string, type: string): Promise<string[]>;
}
