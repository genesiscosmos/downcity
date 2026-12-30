/**
 * City Block 运行上下文协议。
 *
 * 设计边界（中文）：
 * - Block 获得可直接调用的受限 Agent、Session 与 Workspace 句柄，而不是自行用 ID 回查对象。
 * - ID 只承担稳定身份、日志和序列化用途；对象句柄承担进程内通信。
 * - Config 与 Storage 均由 City 按当前 Block 绑定，Block 不能越过自身命名空间。
 */

import type { BlockDowntown } from "@/block/types/BlockDowntown.js";
import type { ModelSetConfig, SessionDescriptor, SessionUserContent } from "@downcity/type";
import type { WorkspaceShell } from "@downcity/type/workspace";
import type { FileSystem } from "@downcity/type";
import type { SessionInteractionPort } from "@downcity/type";
import type { BlockJsonObject, BlockJsonValue } from "./Json.js";
import type { BlockNotificationPublisher } from "./BlockNotification.js";
import type { BlockCall } from "./BlockCall.js";
import type { StepSnapshot } from "./StepSnapshot.js";
import type { BlockActionResult, BlockSnapshot } from "./BlockRuntime.js";
import type { BlockSessionAddress, BlockSessionArchiveInput, BlockSessionArchiveResult, BlockSessionListInput, BlockSessionMetadata, BlockSessionPage } from "./BlockSessionManagement.js";

/** Block 可以写入的日志等级。 */
export type BlockLogLevel = "debug" | "info" | "warn" | "error" | "action";

/** Block 日志的结构化详情；未定义字段会由宿主丢弃。 */
export interface BlockLogDetails {
  /** 单个结构化日志字段。 */
  readonly [key: string]: BlockJsonValue | undefined;
}

/** Block 使用的结构化日志端口。 */
export interface BlockLogger {
  /** 写入一条可等待持久化完成的结构化日志。 */
  log(level: BlockLogLevel, message: string, details?: BlockLogDetails): Promise<void>;
  /** 写入调试日志。 */
  debug(message: string, details?: BlockLogDetails): void;
  /** 写入普通运行日志。 */
  info(message: string, details?: BlockLogDetails): void;
  /** 写入可恢复问题日志。 */
  warn(message: string, details?: BlockLogDetails): void;
  /** 写入失败日志。 */
  error(message: string, details?: BlockLogDetails): void;
}

/** Block 发起 Session prompt 时复用的标准无身份内容片段。 */
export type BlockSessionPromptContent = SessionUserContent;

/** Block 可读取的 Session Turn 最终结果。 */
export interface BlockSessionTurnResult {
  /** Turn 稳定标识。 */
  readonly turn_id: string;
  /** Turn 最终可见文本。 */
  readonly text: string;
  /** Turn 是否成功结束。 */
  readonly success: boolean;
  /** Turn 失败时的错误文本。 */
  readonly error?: string;
}

/** Block 调用 Session prompt 后获得的等待句柄。 */
export interface BlockSessionTurnHandle {
  /** 当前 Turn 稳定标识。 */
  readonly id: string;
  /** 已完成时的同步结果快照。 */
  readonly result: BlockSessionTurnResult | null;
  /** 等待 Turn 收口的 Promise。 */
  readonly finished: Promise<BlockSessionTurnResult>;
}

/** Block 订阅 Session 时收到的结构化变化。 */
export interface BlockSessionMutation extends BlockJsonObject {
  /** Mutation 稳定标识。 */
  readonly mutation_id: string;
  /** Mutation 所属 Session。 */
  readonly session_id: string;
  /** Mutation 层级。 */
  readonly variant: string;
}

/** Block 可直接调用的单个 Session 句柄。 */
export interface BlockSessionHandle extends SessionDescriptor {
  /** Session 稳定标识。 */
  readonly id: string;
  /** Session 创建来源。 */
  readonly type: SessionDescriptor["type"];
  /** 创建方自定义用途。 */
  readonly kind: string;
  /** 已有派生创建引用。 */
  readonly parent?: SessionDescriptor["parent"];
  /** 现有派生工作层级，不由界面猜测。 */
  readonly delegation_depth?: number;
  /** 父创建事实中的类型。 */
  readonly parent_session_type?: SessionDescriptor["parent_session_type"];
  /** 派生工作起始对话。 */
  readonly root_chat_session_id?: string;
  /** Session 绑定的 Workspace 标识。 */
  readonly workspace_id?: string;
  /** 向 Session 提交一条用户输入。 */
  prompt(input: {
    /** 可信宿主绑定的普通输入来源。 */
    readonly actor: import("@downcity/type").SessionPromptActor;
    /** 本次输入的幂等标识。 */
    readonly request_id?: string;
    /** 文本或结构化内容。 */
    readonly query: string | BlockSessionPromptContent[];
  }): Promise<BlockSessionTurnHandle>;
  /** 停止当前 Turn。 */
  stop(): Promise<BlockJsonObject>;
  /** 订阅当前 Session 的后续变化。 */
  subscribe(subscriber: (mutation: BlockSessionMutation) => void | Promise<void>): () => void;
  /** 读取当前 Session 的全部 canonical Message。 */
  messages(): Promise<BlockJsonObject[]>;
  /** 追加一条 Agent 文本消息。 */
  append_agent_message(input: { /** Agent 文本。 */ readonly text: string }): Promise<void>;
}

/** Block 可调用的 Agent Session 集合。 */
export interface BlockSessionCollection {
  /** 分页读取活动会话元数据；不恢复执行器，可按 Workspace 过滤。 */
  list(input?: BlockSessionListInput): Promise<BlockSessionPage>;
  /** 读取活动或已归档会话元数据，不恢复执行器。 */
  metadata(input: BlockSessionAddress): Promise<BlockSessionMetadata>;
  /** 重命名活动会话；归档会话拒绝写入。 */
  rename(input: BlockSessionAddress & { /** 新的用户可见标题。 */ readonly title: string }): Promise<{ /** 已持久化的标题。 */ title: string }>;
  /** 归档空闲会话及其后代；领域服务在提交前用宿主回调校验完整计划的 Workspace，运行或排队节点拒绝。 */
  archive(input: BlockSessionArchiveInput, assert_workspace_access?: (workspace_id: string) => void): Promise<BlockSessionArchiveResult>;
  /** 创建属于当前 Agent 的 Session。 */
  create(input?: {
    /** 可选 Session 来源。 */
    readonly type?: SessionDescriptor["type"];
    /** 创建方自定义用途。 */
    readonly kind?: string;
    /** 可信宿主记录的派生关系。 */
    readonly parent?: SessionDescriptor["parent"];
    /** 只允许选择当前 Block 已登记的执行约束；不包含模型配置。 */
    readonly execution_profile?: { /** 配置标识。 */ id: string; /** 精确版本。 */ version: number };
  }): Promise<BlockSessionHandle>;
  /** 恢复属于当前 Agent 的 Session。 */
  get(session_id: string, type?: string): Promise<BlockSessionHandle>;
  /** 读取单个 Session 的运行句柄。 */
  runtime(session_id: string, type?: string): BlockSessionHandle;
  /** 永久删除一个 Session。 */
  remove(session_id: string, type?: string): Promise<boolean>;
}

/** Agent 默认模型的非秘密描述；自定义客户端可以没有可持久化来源。 */
export interface BlockAgentModel {
  /** 模型客户端的运行时标识，用于展示当前执行模型。 */
  readonly id: string;
  /** 可持久化的来源及原始模型标识；自定义客户端未声明来源时为 null。 */
  readonly reference: import("@downcity/type").ModelReference | null;
}

/** Block 可直接调用的 Agent 受限句柄。 */
export interface BlockAgentHandle {
  /** Agent 稳定标识。 */
  readonly id: string;
  /** Agent 用户可见名称。 */
  readonly name: string;
  /** Agent 可选身份与角色列表快照。 */
  readonly role?: readonly string[];
  /** Agent 能力描述。 */
  readonly description: string;
  /** 当前 Agent 默认模型的标识与来源；未配置时为 null，不暴露模型客户端。 */
  readonly model: BlockAgentModel | null;
  /** 当前 Agent 静态指令快照。 */
  readonly instructions: readonly string[];
  /** 当前 Agent 持有的 Session 集合端口。 */
  readonly sessions: BlockSessionCollection;
  /** Agent 的工作委派服务；服务按可信调用身份检查创建者、层级和父子关系。 */
  readonly work: import("@downcity/agent/contracts").SessionWorkContract;
}

/** Block 可直接使用的 Workspace 受限句柄。 */
export interface BlockWorkspaceHandle {
  /** Workspace 稳定标识。 */
  readonly id: string;
  /** Workspace 用户可见名称。 */
  readonly name: string;
  /** Workspace 绝对根目录。 */
  readonly path: string;
  /** 仅当前调用绑定的 Workspace 可读取受控普通文件；有界、可取消，目录中的其他项目拒绝读取。 */
  read_file(file_path: string, max_bytes: number, abort_signal?: AbortSignal): Promise<Uint8Array>;
  /** Workspace 可选 Shell 端口。 */
  readonly shell?: WorkspaceShell;
  /** 当前 Workspace 环境变量；读当前值，与快照不同。 */
  readonly env: Readonly<Record<string, string>>;
}

/** 当前调用所属的 Session Turn 句柄。 */
export interface BlockTurnHandle {
  /** 本次执行代次；仅有实际 Session 执行时提供。 */
  readonly execution_id?: string;
  /** Turn 稳定标识。 */
  readonly id: string;
  /** 当前 Turn 的取消信号。 */
  readonly abort_signal: AbortSignal;
}

/** City 为当前 Block 提供的私有存储。 */
export interface BlockStorage {
  /** 可选结构化记录，仅限宿主授予的共享域或当前 Agent 私有域。 */
  readonly records?: import("@downcity/type/workspace").StorageRecords;
  /** 当前作用域的绝对根路径。 */
  readonly path: string;
  /** 受当前作用域根目录约束的文件端口。 */
  readonly files: FileSystem;
}

/**
 * Block 之间的嵌套调用端口。
 *
 * 关键点（中文）：来源身份（Session、Turn、交互端口、取消信号）由容器在构造时闭合，
 * 因此调用方只能指定目标与 payload，无法伪造或丢失调用身份。
 */
export interface BlockCityBlocks {
  /** 读取 City 提供给当前 Agent 的指定 Block 定义。 */
  get(block_id: string): unknown | null;
  /** 列出 City 提供给当前 Agent 的 Block 生命周期快照。 */
  snapshots(): BlockSnapshot[];
  /** 调用 City 提供给当前 Agent 的 Block Action。 */
  run_action(input: {
    /** Block ID。 */ readonly block: string;
    /** Action ID。 */ readonly action: string;
    /** 可选 JSON payload。 */ readonly payload?: BlockJsonValue;
  }): Promise<BlockActionResult>;
  /** 在当前调用上下文中运行一个 pipeline hook。 */
  pipeline<TValue extends BlockJsonValue>(point_name: string, value: TValue): Promise<TValue>;
  /** 在当前调用上下文中运行一个 effect hook。 */
  effect<TValue extends BlockJsonValue>(point_name: string, value: TValue): Promise<void>;
}

/** Block 可直接调用的 City 受限句柄。 */
export interface BlockCityHandle {
  /** 当前 City 的稳定标识。 */
  readonly id: string;
  /** City 的 Agent 目录；每次访问均从 City 的当前索引解析。 */
  readonly agents: {
    /** 读取指定 Agent 的调用句柄；不存在时返回 null。 */
    get(agent_id: string): BlockAgentHandle | null;
    /** 列出当前 City 可见的 Agent 句柄。 */
    list(): readonly BlockAgentHandle[];
  };
  /** City 的 Workspace 目录；当前工作区便捷引用也来自该目录。 */
  readonly workspaces: {
    /** 读取指定 Workspace 的调用句柄；不存在时返回 null。 */
    get(workspace_id: string): BlockWorkspaceHandle | null;
    /** 列出当前 City 可见的 Workspace 句柄。 */
    list(): readonly BlockWorkspaceHandle[];
  };
  /** City 的受限 Downtown 模型与 Service 路由；不暴露连接或身份管理。 */
  readonly downtown?: BlockDowntown;
  /** 仅内置 AI 动作使用。读取当前调用的有效配置，null 禁用，undefined 未配置。 */
  resolve_ai_model?<P extends "image" | "asr" | "tts">(purpose: P): ModelSetConfig[P];
  /** 当前调用绑定的 City Block 端口。 */
  readonly blocks: BlockCityBlocks;
}

/**
 * 一次 Block 调用的完整环境。
 *
 * 关键点（中文）
 * - 字段按「Block 代码要回答的问题」组织：为谁运行、在哪个工作区、
 *   属于哪次对话与轮次、模型当时看到什么、我现在在做什么、我的私有资源在哪。
 * - `snapshot` 是本步冻结的事实；`call` 是本次调用的身份。两者分开，
 *   因为一个 Step 可以发起多次调用。
 * - 句柄读活值（`workspace.env`），快照读冻结值（`snapshot.workspace_env`），
 *   两者语义不同，都保留。
 * - 由 `BlockContextProvider` 构造；Block 代码只读。
 */
export class BlockContext {
  /** 当前 City 的受限句柄。 */
  readonly city: BlockCityHandle;

  /** 当前 Agent 的受限句柄；`instructions` 是 Agent 身份，不是某一步的快照。 */
  readonly agent: BlockAgentHandle;

  /** 当前 Workspace 的受限句柄；无项目会话时为空。 */
  readonly workspace?: BlockWorkspaceHandle;

  /** 当前调用所属 Session 句柄；非 Session 调用时为空。 */
  readonly session?: BlockSessionHandle;

  /** 当前调用所属 Turn 句柄；非 Turn 调用时为空。 */
  readonly turn?: BlockTurnHandle;

  /** 本步冻结的事实。 */
  readonly snapshot: StepSnapshot;

  /**
   * Downcity 用户级数据根目录。
   *
   * 关键点（中文）
   * - Agent 私有数据位于其 `agents/<agent-id>/` 下，例如技能目录与记忆目录。
   * - 这是容器事实，由 City 直接提供；Block 不应从自身存储路径向上推断。
   */
  readonly data_root_path: string;

  /** 本次调用的身份与执行面。 */
  readonly call: BlockCall;

  /** 当前 Block 在当前 Agent 范围内的私有存储。 */
  readonly storage: BlockStorage;

  /** City 为当前 Agent/Block 作用域解析出的只读业务配置。 */
  readonly config: BlockJsonObject;

  /** 当前执行范围的结构化日志器。 */
  readonly logger: BlockLogger;

  /** 当前 Block 的通知发布端口。 */
  readonly notifications?: BlockNotificationPublisher;

  constructor(input: {
    /** 当前 City 的受限句柄。 */
    readonly city: BlockCityHandle;
    /** 当前 Agent 的受限句柄。 */
    readonly agent: BlockAgentHandle;
    /** 当前 Workspace 的受限句柄；无项目会话时为空。 */
    readonly workspace?: BlockWorkspaceHandle;
    /** 当前调用所属 Session 句柄。 */
    readonly session?: BlockSessionHandle;
    /** 当前调用所属 Turn 句柄。 */
    readonly turn?: BlockTurnHandle;
    /** 本步冻结的事实。 */
    readonly snapshot: StepSnapshot;
    /** Downcity 用户级数据根目录。 */
    readonly data_root_path: string;
    /** 本次调用的身份与执行面。 */
    readonly call: BlockCall;
    /** 当前 Block 私有存储。 */
    readonly storage: BlockStorage;
    /** 当前 Block 业务配置。 */
    readonly config: BlockJsonObject;
    /** 当前执行范围日志器。 */
    readonly logger: BlockLogger;
    /** 当前 Block 通知端口。 */
    readonly notifications?: BlockNotificationPublisher;
  }) {
    this.city = input.city;
    this.agent = input.agent;
    if (input.workspace) this.workspace = input.workspace;
    this.snapshot = input.snapshot;
    this.data_root_path = input.data_root_path;
    this.call = input.call;
    this.storage = input.storage;
    this.config = input.config;
    this.logger = input.logger;
    if (input.session) this.session = input.session;
    if (input.turn) this.turn = input.turn;
    if (input.notifications) this.notifications = input.notifications;
    Object.freeze(this);
  }

  /** 本次调用的取消信号；唯一来源，不再与快照重复。 */
  get abort_signal(): AbortSignal {
    return this.call.abort_signal;
  }
}
