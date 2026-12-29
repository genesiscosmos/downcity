/**
 * Session 集合存储类型。
 *
 * 关键点（中文）
 * - AgentSessions 只通过该接口管理 Session 生命周期和索引。
 * - 接口不暴露物理目录，避免 Session 领域重新依赖路径约定。
 */

import type { AgentArchiveEntry, AgentArchiveVersion } from "@/types/agent/SessionTypes.js";
import type { AgentArchiveSessionResult, AgentArchiveSessionsInput, AgentArchiveSessionsResult, AgentCleanArchiveResult, AgentListSessionsInput, AgentSessionSummaryPage } from "@/types/agent/SessionTypes.js";
import type { SessionReadView } from "./SessionReadView.js";
import type { SessionStorage } from "@/types/store/SessionStorage.js";
import type { SessionDescriptor } from "@downcity/type";
import type { AgentInteraction } from "@/types/agent/AgentInteractions.js";

/** 一个 Agent 所属全部 Session 的持久化入口。 */
export interface SessionStore {
  /** 共享 Agent DB 的通用 JSON 变量，无 Session 外键或业务键解释。 */
  readonly variables: import("../agent/AgentVariables.js").AgentVariables;

  /** 为一个新 Session 创建稳定持久化视图；完整来源只在创建时由调用方提供。 */
  create_session(session_id: string, descriptor: SessionDescriptor, workspace_id?: string, title?: string): SessionStorage;

  /** 持久业务创建键关联新 UUID；归档和删除不允许以原键复活或改选。 */
  ensure_creation(creation_key: string, descriptor: SessionDescriptor, workspace_id?: string): Promise<SessionStorage>;

  /** 打开一个已有 Session；完整来源必须从数据库状态恢复。 */
  open_session(session_id: string, type?: string): Promise<SessionStorage>;

  /** 按输入顺序批量读取最多 100 条精确元数据；不存在为 null，存储失败继续抛出。 */
  read_metadata(addresses: readonly import("@/types/agent/SessionMetadata.js").SessionMetadataAddress[]): Promise<(import("@/types/agent/SessionMetadata.js").SessionMetadataResult | null)[]>;

  /** 读取活动逻辑地址，不回落归档，不恢复执行器或修改生命周期。 */
  read_session(session_id: string, type: string): Promise<SessionReadView>;

  /** 通过稳定记录 UUID 精确读取归档，不猜同逻辑 ID 的任意归档记录。 */
  read_archived_session(session_id: string): Promise<SessionReadView>;

  /** 永久删除一条精确归档记录，并在同一事务登记附件清理。 */
  remove_archived_session(session_id: string): Promise<boolean>;

  /** 只读查询所有来源的活动 pending 交互；不恢复 Session 或扫描完整历史。 */
  list_pending_interactions(): Promise<AgentInteraction[]>;
  /** 按来源或 ID 读取本 Agent 的历史，包含归档；不授予响应能力。 */
  list_interactions(query: SessionInteractionQuery): Promise<AgentInteraction[]>;

  /** 按普通 Work 的宿主创建键前缀核对用途；不依赖可裁剪的会话内容。 */
  matches_creation(session_id: string, prefix: string): Promise<boolean>;

  /** 判断活动 Session 是否存在。 */
  has_session(session_id: string, type?: string): Promise<boolean>;

  /** 永久删除活动 Session 的全部领域数据。 */
  remove_session(session_id: string, type?: string): Promise<boolean>;

  /** 清空活动 Session 的 Message 数据。 */
  clear_session_messages(session_id: string, type?: string): Promise<boolean>;

  /** 将已持久化完成日志的结束时间幂等投影到目录，不加载执行器。 */
  record_turn_finished(session_id: string, finished_at: number): Promise<void>;

  /** 以同一游标分页读取当前 Agent 活动和归档的 Chat、Work 会话。 */
  list_session_history(input: Pick<AgentListSessionsInput, "limit" | "cursor">): Promise<{
    /** 当前页的会话摘要及各自的存储分区。 */
    items: Array<AgentSessionSummaryPage["items"][number] & {
      /** 为真时必须通过归档入口读取会话。 */
      archived: boolean;
    }>;
    /** 目标 Agent 的后续页游标；无更多会话时省略。 */
    next_cursor?: string;
  }>;

  /** 返回活动 Session 摘要页。 */
  list_sessions(
    input: AgentListSessionsInput | undefined,
    executing_session_ids: ReadonlySet<string>,
  ): Promise<AgentSessionSummaryPage>;

  /** 创建或恢复原持久化后序UUID归档计划，不重扫已有操作。 */
  prepare_archive(input: import("./AgentArchivePlan.js").AgentArchivePlanInput): Promise<import("./AgentArchivePlan.js").AgentArchivePlan>;
  /** 按原计划位置原子归档节点并推进持久进度。 */
  commit_archive_node(input: import("./AgentArchivePlan.js").AgentArchiveNodeCommit): Promise<import("./AgentArchivePlan.js").AgentArchivePlan>;
  /** 读取原操作计划，用于重入和可信权限核对。 */
  read_archive_plan(operation_id: string): Promise<import("./AgentArchivePlan.js").AgentArchivePlan | null>;

  /** 将活动 Session 原子迁入归档区。 */
  archive_session(session_id: string, type?: string): Promise<AgentArchiveSessionResult>;

  /** 返回已归档 Session 摘要页。 */
  list_archived_sessions(
    input?: AgentArchiveSessionsInput,
  ): Promise<AgentArchiveSessionsResult>;

  /** 跨类别列出归档确认快照。 */
  archive_entries(): Promise<AgentArchiveEntry[]>;
  /** 仅恢复与给定版本相符的归档子树。 */
  restore_archive(session_id: string, version: number | import("@/types/agent/SessionTypes.js").AgentArchiveRestoreScope): Promise<string[]>;
  /** 若提供快照，仅移除该快照仍然匹配的记录。 */
  clean_archive(expected?: readonly AgentArchiveVersion[]): Promise<AgentCleanArchiveResult>;

  /** 刷新并释放当前 Store 持有的资源。 */
  dispose(): Promise<void>;
}

/** 至少提供 session_id、interaction_id 或 status；其他条件取交集。 */
export interface SessionInteractionQuery {
  /** 交互状态；单独提供时跨来源读取该状态的历史。 */
  status?: string;
  /** 来源会话永久标识。 */
  session_id?: string;
  /** 交互标识；复制历史可能命中多个来源。 */
  interaction_id?: string;
  /** 来源分类。 */
  session_type?: string;
  /** 发起请求的 Turn。 */
  turn_id?: string;
  /** 发起请求的工具调用。 */
  tool_call_id?: string;
}
