/** GroupSession 的公开领域类型：一次 Group 的独立群聊上下文。 */

import type { GroupMessagePage, GroupMessagePageInput } from "./GroupSessionStore.js";
import type { AgentSession } from "@/types/agent/SessionActor.js";
import type { GroupEvent, GroupMessage } from "./GroupEvent.js";
import type { Agent } from "@/agent/Agent.js";
import type { WorkspaceRuntime } from "@downcity/type";
import type { RespondSessionInteractionInput } from "@downcity/type";

export type { GroupMemberRuntime, GroupStatusPhase, GroupEvent } from "./GroupEvent.js";

/** Group 事件订阅回调。 */
export type GroupEventSubscriber = (event: GroupEvent) => void | Promise<void>;

/** 取消 Group 消息订阅。 */
export type GroupEventUnsubscribe = () => void;

/** GroupSession 接收一条用户消息后的异步调度回执。 */
export interface GroupPromptResult {
  /** 当前用户消息对应的 GroupTurn 标识。 */
  readonly turn_id: string;
  /** 用户消息是否已经成功写入并开始调度；不代表成员已经完成回复。 */
  readonly success: boolean;
  /** 回执生成时共享消息总数。 */
  readonly message_count: number;
}

/** 向 GroupSession 发言的输入。 */
export interface GroupPromptInput {
  /** 用户消息正文。 */
  readonly query: string | readonly import("@downcity/type").SessionModelUserContent[];
  /** 结构化点名；重试必须沿用同一份身份快照。 */
  readonly mentions?: GroupMessage["mentions"];
  /** 可选的业务请求身份；同一会话重试相同正文时复用，避免重复写入或调度。 */
  readonly request_id?: string;
}

/** GroupSession 列表使用的轻量摘要，不加载消息历史。 */
export interface GroupSessionSummary {
  /** GroupSession 稳定标识。 */
  readonly id: string;
  /** 所属 Group 稳定标识。 */
  readonly group_id: string;
  /** 首次创建时间戳。 */
  readonly created_at: number;
  /** 最近更新时间戳。 */
  readonly updated_at: number;
  /** 已持久化消息数量。 */
  readonly message_count: number;
  /** 当前 GroupSession 绑定的 Workspace 标识。 */
  readonly workspace_id?: string;
  /** 当前 GroupSession 持久化的用户可见标题。 */
  readonly title?: string;
  /** 最后一条消息的用户可见预览。 */
  readonly preview_text?: string;
}

/** GroupSession 的创建输入；第一阶段不允许调用方指定 session_id。 */
export interface GroupSessionCreateInput {
  /** 当前群聊使用的 Workspace；省略时使用内存执行上下文。 */
  readonly workspace?: WorkspaceRuntime;
}

/** 恢复 GroupSession 时的上下文输入。 */
export interface GroupSessionGetInput {
  /** 当前群聊使用的 Workspace；必须与持久化 metadata 一致。 */
  readonly workspace?: WorkspaceRuntime;
}

/** GroupSession 列表过滤条件。 */
export interface GroupSessionListInput {
  /** 只返回绑定到指定 Workspace 的群聊上下文。 */
  readonly workspace_id?: string;
}

/**
 * 归档一个 GroupSession 的结果。
 *
 * 归档是一次**目录搬迁**（活动区 → 归档区），不是打标记：
 * 它让「活动列表」天然只含活动项，不需要在每次查询里过滤。
 */
export interface GroupSessionArchiveResult {
  /** 被归档的 GroupSession 标识。 */
  readonly session_id: string;
  /** 归档发生的时间戳。 */
  readonly archived_at: number;
}

/** 列出已归档 GroupSession 的过滤条件。 */
export interface GroupSessionArchiveListInput {
  /** 只返回绑定到指定 Workspace 的归档群聊。 */
  readonly workspace_id?: string;
}

/** 清空归档后的结果。 */
export interface GroupSessionCleanArchiveResult {
  /** 被永久删除的归档 GroupSession 标识。 */
  readonly removed_session_ids: readonly string[];
}

/** GroupSession 公开能力。 */
export interface GroupSessionContract {
  /** 当前群聊上下文的稳定标识。 */
  readonly id: string;
  /** 所属 Group 的稳定标识。 */
  readonly group_id: string;
  /** 当前 GroupSession 绑定的 Workspace ID；未绑定时为空。 */
  readonly workspace_id?: string;
  /** 修改当前 GroupSession 的 canonical 用户可见标题。 */
  rename(title: string): Promise<string>;
  /** 立即追加用户消息并开始异步群聊调度。 */
  prompt(input: GroupPromptInput): Promise<GroupPromptResult>;
  /** 以公开失败 ID 恢复单个成员；不能由客户端指定成员、正文或私人执行身份。 */
  retry_member(message_id: string): Promise<void>;
  /** 读取共享消息事实快照。 */
  messages(): Promise<readonly GroupMessage[]>;
  /** 订阅共享消息。 */
  subscribe(subscriber: GroupEventSubscriber): GroupEventUnsubscribe;
  /** 响应成员 Agent Session 当前等待的 Interaction。 */
  respond_interaction(input: RespondSessionInteractionInput): Promise<void>;
  /** 受信客户端提交私密问答；明文不进入 Group 共享消息。 */
  submit_private_question(input: RespondSessionInteractionInput): Promise<void>;
  /** 停止当前传播和成员执行；停止完成后可再次 prompt。 */
  stop(): Promise<void>;
  /** 释放当前上下文，不再接受新的 prompt。 */
  dispose(): Promise<void>;
}

/** GroupSession 的公开实例类型。 */
export interface GroupSession extends GroupSessionContract {}

/** 归档列表摘要；时间与会话 ID 共同标识本次归档。 */
export interface ArchivedGroupSessionSummary extends GroupSessionSummary {
  /** 归档时间（毫秒）；未记录时间的存量归档使用创建时间。 */
  readonly archived_at: number;
}

/** 清理确认时展示的单条归档。 */
export interface GroupArchiveEntry extends GroupSessionArchiveResult {
  /** 群聊标题；没有标题时使用预览或会话 ID。 */
  title: string;
}

/** GroupSession 集合公开能力。 */
export interface GroupSessions {
  /** 返回当前已加载的群聊，不创建、不恢复历史。 */
  peek(session_id: string): GroupSession | undefined;
  /** 只查内存中的恢复绑定，不因读取历史创建或恢复群会话。 */
  can_retry_member(session_id: string, message_id: string): boolean;
  /** 打开 Group 固定自身会话；标识等于 group_id，不存在时创建。Workspace 由宿主提供。 */
  self(input?: GroupSessionCreateInput): Promise<GroupSession>;
  /** 创建一个新的群聊上下文，标识由集合内部生成。 */
  create(input?: GroupSessionCreateInput): Promise<GroupSession>;
  /** 从 Storage 恢复当前 Group 的一个群聊上下文。 */
  get(session_id: string, input?: GroupSessionGetInput): Promise<GroupSession | null>;
  /** 从 Storage 恢复当前 Group 的全部群聊上下文（不含已归档）。 */
  list(input?: GroupSessionListInput): Promise<readonly GroupSessionSummary[]>;
  /** 释放并移除指定群聊上下文。 */
  remove(session_id: string, input?: GroupSessionGetInput): Promise<GroupSession | null>;
  /**
   * 归档指定群聊上下文：从活动区迁入归档区。
   *
   * 与 `remove` 的区别是**可逆性**：归档只是收起来，数据仍在归档区；
   * 而 `remove` 是永久删除。因此正在执行的群聊不能归档（先停再归档）。
   */
  archive(session_id: string): Promise<GroupSessionArchiveResult>;
  /** 列出已归档的群聊上下文摘要。 */
  archived(input?: GroupSessionArchiveListInput): Promise<readonly ArchivedGroupSessionSummary[]>;
  /** 返回所有 Workspace 的归档确认快照。 */
  archive_entries(): Promise<GroupArchiveEntry[]>;
  /** 只读分页，不初始化群聊或触发成员调度。 */
  archived_messages(session_id: string, input?: GroupMessagePageInput): Promise<GroupMessagePage>;
  /** 恢复指定归档版本，返回实际迁回活动区的会话 ID。 */
  restore(session_id: string, archived_at: number): Promise<string[]>;
  /** 仅删除确认快照中版本仍一致的归档；省略时清空全部。 */
  clean_archive(expected?: readonly GroupSessionArchiveResult[]): Promise<GroupSessionCleanArchiveResult>;
  /**
   * 永久删除当前 Group 的全部群聊数据（活动区 + 归档区）。
   *
   * 它服务于「Group 被删除」：Group 是群聊的**所有者**，所有者消失时它拥有的数据
   * 不该继续存在。与 `dispose` 的区别：那个只释放运行时实例，数据仍在磁盘上。
   */
  purge(): Promise<void>;
}

/** GroupSession 的内部依赖快照。 */
export interface GroupSessionRuntimeContext {
  /** 当前 Group 的成员。 */
  readonly members: readonly Agent[];
  /** 当前 Group 的协作说明。 */
  readonly instruction?: string;
  /** 当前 Group 的稳定标识。 */
  readonly group_id: string;
  /** 当前 Group 的展示名称。 */
  readonly group_name: string;
}

/** 当前群聊上下文中由 Agent 持有的成员 Session。 */
export type GroupMemberSession = AgentSession;
