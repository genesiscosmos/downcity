/**
 * RemoteAgent transport 协议。
 *
 * 关键点（中文）
 * - RemoteSession 只依赖这里定义的最小会话传输能力。
 * - HTTP / RPC transport 只负责协议适配，不持有 session 编排逻辑。
 */

import type {
  AgentCreateSessionInput,
  AgentListSessionsInput,
  AgentArchiveSessionInput,
  AgentArchiveSessionsInput,
  AgentArchiveSessionResult,
  AgentArchiveSessionsResult,
  AgentCleanArchiveResult,
  AgentSessionForkInput,
  AgentSessionInfo,
  AgentSessionStatus,
  AgentSessionSummaryPage,
  AgentSessionSystemSnapshot,
} from "@downcity/agent";
import type {
  RemoteAgentBlockActionInput,
  RemoteAgentBlockActionResult,
} from "@/types/remote/RemoteAgentBlockAction.js";
import type { SessionMutation } from "@downcity/agent";
import type {
  RespondSessionInteractionInput,
  SessionInteractionResult,
  SessionInteractionRequest,
} from "@downcity/agent";
import type { RemotePromptInput, PromptBlockChannel, OpenPromptBlockChannel } from "@/types/remote/PromptBlockTransport.js";
import type { AgentSessionStopResult } from "@downcity/agent";
import type {
  ListSessionMessagesInput,
  SessionMessagePage,
} from "@downcity/agent";

/**
 * Transport 持有的事件订阅句柄。
 */
export type TransportSubscription = {
  /** 关闭当前订阅。 */
  close(): Promise<void>;
};

/**
 * 单个远程 session 所需的 transport 能力。
 */
export type RemoteSessionTransport = {
  /** 读取 session 信息。 */
  get_info(session_id: string, type?: string): Promise<AgentSessionInfo>;
  /** 发送 prompt。 */
  prompt(
    session_id: string,
    type: string,
    input: RemotePromptInput,
  ): Promise<import("@/types/remote/RemoteTurn.js").RemotePromptTurn>;
  /** 为本次 Prompt 建立独立执行通道。 */
  open_block_channel(input: OpenPromptBlockChannel): Promise<PromptBlockChannel>;
  /** 停止当前 session turn，并取消未吸收队列。 */
  stop(session_id: string, type: string, expected_turn_id?: string, expected_message?: import("@downcity/type").SessionMessageCheckpoint): Promise<AgentSessionStopResult>;
  /** 订阅 session 事件。 */
  subscribe(params: {
    session_id: string;
    type: string;
    on_ready: () => void;
    on_event: (mutation: SessionMutation) => void;
    /** 底层事件连接结束后的通知；主动关闭不触发。 */
    on_close: (error?: unknown) => void;
  }): Promise<TransportSubscription>;
  /** 读取 Session Message。 */
  messages(
    session_id: string,
    type: string,
    input?: ListSessionMessagesInput,
  ): Promise<SessionMessagePage>;
  /** 读取 system snapshot。 */
  system(session_id: string, type: string): Promise<AgentSessionSystemSnapshot>;
  /** 分叉 session。 */
  fork(
    session_id: string,
    type: string,
    input?: AgentSessionForkInput | string,
  ): Promise<AgentSessionInfo>;
  /** 列出指定 Session 正在等待用户响应的 Interaction。 */
  interactions(session_id: string, type: string): Promise<SessionInteractionRequest[]>;
  /** 读取指定 Session 的运行与安全状态。 */
  status(session_id: string, type: string): Promise<AgentSessionStatus>;
  /** 向原进程的当前失败绑定提交一次 Retry；不重建 Prompt 或保存回执。 */
  retry_model_step(session_id: string, type: string, input: import("@downcity/type").SessionModelRetryInput): Promise<import("@downcity/type").SessionModelRetryResult>;
  /** 提交指定 Session 的 Interaction 用户响应。 */
  respond(
    session_id: string,
    type: string,
    input: RespondSessionInteractionInput,
  ): Promise<SessionInteractionResult>;
};

/**
 * RemoteAgent 顶层 transport 能力。
 */
export type RemoteAgentTransport = RemoteSessionTransport & import("@/types/remote/RemoteAgentInteractions.js").RemoteAgentInteractionTransport & {
  /** 读取精确归档记录元数据，不获取可执行actor。 */
  archived_snapshot(session_id: string): Promise<import("@downcity/agent").SessionArchivedSnapshot>;
  /** 分页读取该UUID的canonical历史。 */
  /** 只读归档中的单个 Part，沿用绑定的 Agent。 */
  archived_part(session_id: string, part_id: string, message_id?: string): Promise<import("@downcity/type").SessionMessage["parts"][number]>;
  archived_messages(session_id: string, input?: import("@downcity/agent").SessionReadMessagesInput): Promise<SessionMessagePage>;
  /** 独立读取该UUID的持久化配置。 */
  archived_configuration(session_id: string): Promise<import("@downcity/agent").SessionReadConfiguration>;
  /** 读取该 UUID 的持久实际计量和版本，不恢复归档 Session 或执行器。 */
  archived_context_usage(session_id: string): Promise<import("@downcity/type").SessionContextUsageState>;
  /** 读取该UUID的pending信息，不授予响应权限。 */
  archived_interactions(session_id: string): Promise<SessionInteractionRequest[]>;
  /** 删除精确归档记录，执行端仍执行宿主权限校验。 */
  remove_archived(session_id: string): Promise<boolean>;
  /** 仅支持能在宿主事务内核对项目授权的传输。 */
  restore_archive?(session_id: string, archived_at: number, type: 'chat' | 'work'): Promise<string[]>;
  /** 新建 session。 */
  create_session(input?: AgentCreateSessionInput): Promise<AgentSessionInfo>;
  /** 列出 sessions。 */
  list_sessions(input?: AgentListSessionsInput): Promise<AgentSessionSummaryPage>;
  /** 归档 session。 */
  archive_session(input: AgentArchiveSessionInput): Promise<AgentArchiveSessionResult>;
  /** 列出已归档 sessions。 */
  archive_sessions(input?: AgentArchiveSessionsInput): Promise<AgentArchiveSessionsResult>;
  /** 清空归档 sessions。 */
  clean_archive(): Promise<AgentCleanArchiveResult>;
  /** 执行远程 Agent runtime 内的 block action。 */
  run_block_action(
    input: RemoteAgentBlockActionInput,
  ): Promise<RemoteAgentBlockActionResult>;
  /** 关闭 transport 持有的长期连接。 */
  close?(): Promise<void>;
};
