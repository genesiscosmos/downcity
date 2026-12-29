/**
 * Agent 面向 SDK 用户的 Session 集合类型。
 *
 * Session 归 Agent 所有；Workspace 归属在创建时确定，恢复仅装配同 ID 执行资源。
 */

import type { WorkspaceRuntime, SessionDescriptor } from "@downcity/type";
import type { AgentSession } from "@/types/agent/SessionActor.js";
import type { AgentArchiveEntry, AgentArchiveVersion, AgentCreateSessionInput, AgentArchiveSessionInput, AgentArchiveSessionResult, AgentArchiveSessionsInput, AgentArchiveSessionsResult, AgentCleanArchiveResult, AgentListSessionsInput, AgentSessionSummaryPage } from "@/types/agent/SessionTypes.js";
import type { SessionPort } from "@/types/session/SessionPort.js";
import type { SessionRemovalEvent } from "@/types/agent/SessionRemoval.js";

/** 创建 Agent Session 的公开参数。 */
export interface AgentCreateSessionOptions extends AgentCreateSessionInput {
  /** 新 Session 的初始目录；省略时使用 Agent 的默认目录，两者都没有则无项目上下文。 */
  workspace?: WorkspaceRuntime;
  /** 是否继承 Agent 默认目录；普通 SDK 默认 true，后台宿主显式传 false。 */
  inherit_workspace?: boolean;
}

/** 恢复 Agent Session 原 Workspace 的执行资源。 */
export interface AgentGetSessionOptions {
  /** 必须匹配持久化归属；省略时只恢复历史与配置，不继承 Agent 默认 Workspace。 */
  workspace?: WorkspaceRuntime;
}

/** Agent 公开的 Session 创建入口。 */
export interface AgentSessionCollection {
  /** 在指定 Workspace 中创建一个属于当前 Agent 的 Session。 */
  create(options?: AgentCreateSessionOptions): Promise<AgentSession>;

  /** 仅检查普通 Work 是否以指定的宿主业务键前缀创建，不返回键或消息。 */
  matches_creation(session_id: string, prefix: string): Promise<boolean>;

  /** 普通 Work 的可信宿主持久幂等创建，不附加 profile 或父子控制关系。 */
  ensure_session(input: {
    /** 包含业务用途的稳定宿主键；重复键必须保持相同 Workspace。 */
    creation_key: string;
    /** 显式固定的项目资源。 */
    workspace: WorkspaceRuntime;
  }): Promise<AgentSession>;

  /** 宿主注册专用执行配置；不暴露为模型或远程 Session action。 */
  register_execution_profile(profile: import("./SessionExecutionProfile.js").SessionExecutionProfile): () => void;

  /** 宿主幂等创建受执行约束管理的 Session；配置仅替换明确提供的能力。 */
  create_execution_session(input: import("./SessionExecutionProfile.js").SessionExecutionProfileSelection & SessionDescriptor & {

    /** 创建时固定的 Workspace 标识，也可只作为范围元数据。 */
    workspace_id?: string;
    /** 显式注入同 ID 的项目资源；省略时不授予 Workspace 能力。 */
    workspace?: WorkspaceRuntime;
  }): Promise<AgentSession>;

  /** 按持久化请求身份读取完成写前日志，不依赖内存 Promise。 */
  read_execution_state(session_id: string, type: string, input: {
    /** 指定 Turn ID，与 request_id 互斥。 */
    turn_id?: string;
    /** prompt 使用的业务幂等键。 */
    request_id?: string;
  }): Promise<import("@/agent/SessionExecutionRead.js").SessionExecutionReadResult>;

  /** 宿主读取原始持久化视图；读取前仍校验 Session 的执行配置可恢复。 */
  read_session_storage(session_id: string, type: string): Promise<import("@/types/store/SessionStorage.js").SessionStorage>;

  /** 监听本地新会话初始化完成；监听器完成后创建才返回，取消函数释放订阅。 */
  on_created(listener: (session: AgentSession) => void | Promise<void>): () => void;

  /** 监听 Session Workspace 等目录元数据变化，仅传递事实失效信号。 */
  on_directory_changed(listener: () => void): () => void;

  /** 监听成功归档或删除活动会话；监听器失败不回滚领域提交。 */
  on_removed(listener: (event: SessionRemovalEvent) => void | Promise<void>): () => void;

  /** 监听缓存实例释放（含卸载、归档和 Agent 关闭）；仅用于宿主清理附属资源，不改变领域状态。 */
  on_released(listener: (session: AgentSession) => void): () => void;
  /** 按持久身份观察现有和随后恢复的实例；不创建执行器。回调返回该实例的释放函数。 */
  on_attached(id: string, type: string, attach: (session: AgentSession) => () => void): () => void;

  /** 在指定 Workspace 中恢复一个已经属于当前 Agent 的 Session。 */
  get(
    session_id: string,
    type?: string,
    options?: AgentGetSessionOptions,
  ): Promise<AgentSession>;

  /** 按永久 UUID 读取活动历史；分类仅用于一致性校验，不恢复执行器。 */
  read(session_id: string, type?: string): Promise<import("../store/SessionReadView.js").SessionReadView>;

  /** 按输入顺序批量读取最多 100 条精确元数据；不存在为 null，存储失败继续抛出。 */
  read_metadata(addresses: readonly import("@/types/agent/SessionMetadata.js").SessionMetadataAddress[]): Promise<(import("@/types/agent/SessionMetadata.js").SessionMetadataResult | null)[]>;

  /** 列出当前 Agent 的活动 Session。 */
  list(input?: AgentListSessionsInput): Promise<AgentSessionSummaryPage>;

  /** 归档 Session 子树；可由宿主在提交前校验固定计划中每个节点的 Workspace。 */
  archive(input: AgentArchiveSessionInput, assert_workspace_access?: (workspace_id: string) => void): Promise<AgentArchiveSessionResult>;

  /** 列出已归档 Session。 */
  archived(input?: AgentArchiveSessionsInput): Promise<AgentArchiveSessionsResult>;

  /** 按稳定记录 UUID 只读访问归档，不恢复执行。 */
  read_archived(session_id: string): Promise<import("../store/SessionReadView.js").SessionReadView>;

  /** 按稳定记录 UUID 删除单条归档，不能误删同逻辑 ID 的新活动会话。 */
  remove_archived(session_id: string): Promise<boolean>;

  /** 获取全部类别的归档确认快照，空库返回空数组。 */
  archive_entries(): Promise<AgentArchiveEntry[]>;

  /** 精确恢复该归档版本及其同次归档后代，版本不匹配时返回空数组。 */
  restore(session_id: string, version: number | import("@/types/agent/SessionTypes.js").AgentArchiveRestoreScope): Promise<string[]>;

  /** 提供快照时仅删除仍为该版本的条目；省略时按当前全量快照清理。 */
  clean_archive(expected?: readonly AgentArchiveVersion[]): Promise<AgentCleanArchiveResult>;

  /** 获取 Session runtime port。 */
  runtime(session_id: string, type?: string): SessionPort;

  /** 宿主移除资源前同步关闭空闲缓存会话输入，忙碌拒绝；返回显式解锁函数。 */
  guard_idle(workspace_id?: string): () => void;

  /** 只观察已缓存实例；不存在时返回 undefined，不触发恢复执行或目录注入。 */
  peek(session_id: string, type?: string): AgentSession | undefined;

  /** 当前集合仍有接收、活 Turn 或收尾需保护；当前模型故障不释放该能力。 */
  has_live_execution(workspace_id?: string): boolean;

  /** 返回当前 Agent 正在执行的 Session 标识。 */
  list_executing_session_ids(): string[];

  /** 永久删除 Session。 */
  remove(session_id: string, type?: string): Promise<boolean>;

  /** 清空 Session 消息。 */
  clear_messages(session_id: string, type?: string): Promise<boolean>;

  /**
   * 释放一个空闲 Session 的运行时实例。
   *
   * 只影响内存缓存；消息与元数据仍在 Store 中，下次 `get()` 会重新恢复。
   * 正在执行的 Session 不会被释放，返回是否真的释放。
   * 调用方必须先解除对该实例的订阅，否则重新 `get()` 得到的新实例不会再被订阅。
   */
  release(session_id: string, type?: string): boolean;
}
