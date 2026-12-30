/**
 * Block 生命周期可使用的 City 宿主能力。
 *
 * Block 由 City 持有一个实例，并在 `initialize` 中注册管理动作、初始化全局资源；
 * `dispose` 使用同一个稳定上下文完成释放。这里不再声明第二套 main 生命周期。
 */

import type { BlockDowntown } from "@/block/types/BlockDowntown.js";
import type { BlockInteractionHost } from "./BlockInteraction.js";
import type {
  BlockContext,
  BlockLogger,
  BlockSessionMutation,
  BlockSessionPromptContent,
  BlockSessionTurnResult,
  BlockStorage,
} from "./BlockContext.js";
import type { BlockJsonObject, BlockJsonValue } from "./Json.js";
import type { BlockNotificationPublisher } from "./BlockNotification.js";

/** 正式视图中静态声明的公开 Block Action；不包含宿主身份或权限。 */
export interface BlockViewAction {
  /** 已注册 Block 的名字。 */ readonly block: string;
  /** Block 的公开 Action 名字。 */ readonly action: string;
  /** 从已发布源码恢复的完整静态参数。 */ readonly input: BlockJsonObject;
}

/** 宿主设置表单提交的私密值，按当前实例作用域暂存和清理。 */
export interface HostCredentials {
  /** 在新键写入并检查凭据库可读，调用者在成功后才提交引用。 */
  stage(key: string, value: string): Promise<void>;
  /** 清理未提交或已被替代的表单凭据。 */
  remove(key: string): Promise<void>;
}

/** Block 注册的一个页面业务动作。 */
export interface BlockHostAction {
  /** Block 内稳定且唯一的动作 ID。 */
  readonly id: string;
  /** 执行动作；输入和输出必须可以序列化为 JSON。 */
  readonly run: (input: BlockJsonValue | undefined, host: {
    /** 仅宿主表单提交期间有效，普通 Agent Action 无此写入端口。 */
    readonly credentials: HostCredentials;
  }) => BlockJsonValue | Promise<BlockJsonValue>;
}

/** Block 注册的一个配置动作。 */
export interface BlockConfigAction {
  /** Block 内稳定且唯一的动作 ID。 */
  readonly id: string;
  /** 在当前 Block 配置范围内执行动作。 */
  readonly run: (
    input: BlockJsonValue | undefined,
    context: BlockConfigActionContext,
  ) => BlockJsonValue | Promise<BlockJsonValue>;
}

/** 当前 Block 唯一配置的存储端口。 */
export interface BlockConfigStore {
  /**
   * 当前 Block 配置的持久化文件绝对路径；无文件存储时为空。
   *
   * 物理布局属于 City，因此由宿主告知而不是让 Block 自己拼路径：
   * 界面可以展示它并提供「在文件管理器中打开」，而不必知道目录规则。
   */
  readonly path: string;
  /** 同步读取当前 Block 的完整配置快照。 */
  get(): BlockJsonObject;
  /** 原子替换当前 Block 的完整配置。 */
  set(config: BlockJsonObject): Promise<void>;
}

/** Block 在 City 生命周期中发起的一次 Agent Session Turn。 */
export interface BlockHostSessionTurn {
  /** 当前 Session 的稳定 ID。 */
  readonly session_id: string;
  /** 当前 Turn 的稳定 ID。 */
  readonly turn_id: string;
  /** 等待 Turn 完成并返回稳定结果。 */
  readonly finished: Promise<BlockSessionTurnResult>;
  /** 订阅当前 Session 后续变化；返回取消订阅函数。 */
  subscribe(subscriber: (mutation: BlockSessionMutation) => void | Promise<void>): () => void;
  /** 请求停止当前 Session 正在执行的 Turn。 */
  stop(): Promise<void>;
}

/** 每次配置动作调用获得的动态上下文。 */
export interface BlockConfigActionContext {
  /** 已绑定当前 Block 身份的唯一配置存储。 */
  readonly config: BlockConfigStore;
}

/** 宿主登记且允许 Block 感知的 Workspace。 */
export interface BlockHostWorkspace {
  /** Workspace 的稳定 ID。 */
  readonly workspace_id: string;
  /** Workspace 的用户可见名称。 */
  readonly name: string;
  /** Workspace 的绝对根路径。 */
  readonly workspace_path: string;
}

/** Block 可管理的宿主 Agent 摘要。 */
export interface BlockHostAgent {
  /** Agent 的稳定 ID。 */
  readonly agent_id: string;
  /** Agent 的用户可见名称。 */
  readonly name: string;
  /** 公开角色标签，供群聊路由识别职责，不包含指令或私有记忆。 */
  readonly role?: readonly string[];
}

/** Block 可使用的宿主系统能力。 */
export interface BlockHostSystem extends BlockInteractionHost {
  /** 仅向 UI Block 提供；按原消息的 Session 绑定工作区，不接受页面指定的执行上下文。 */
  readonly view_actions?: {
    /** 发布前在当前会话检查公开动作、可用性和参数，不执行操作。 */
    available(context: BlockContext, declaration: BlockViewAction): Promise<boolean>;
    /** 执行已由 UI Block 核对来源的静态动作；不向视图返回执行结果。 */
    run(input: BlockViewAction & {
      /** 原消息所属 Agent。 */ readonly agent_id: string;
      /** 原消息所属 Session 的存储类型。 */ readonly session_type: string;
      /** 原消息所属 Session。 */ readonly session_id: string;
      /** 从已发布的消息读取的来源轮次。 */ readonly turn_id: string;
    }): Promise<void>;
  };
  /** 读取本机稳定身份与基础资料，不涉及登录账号和记忆正文。 */
  read_local_user(): Promise<import("../../local/types/LocalUser.js").LocalUser>;
  /** 由 Memory 的宿主资料设置入口更新显示名，不能替换身份。 */
  update_local_user(input: { /** 新的显示名称。 */ display_name: string }): Promise<import("../../local/types/LocalUser.js").LocalUser>;
  /** Interaction Block注册持久通知接收器；释放时撤销，避免双重存储。 */
  register_notification_receiver(receiver: import("./BlockNotification.js").BlockNotificationReceiver): () => void;
  /** 只解析明确引用的来源；结果与输入同序，不枚举 Session 集合或恢复执行器。 */
  resolve_notification_targets(targets: readonly import("./BlockNotification.js").BlockNotificationTarget[]): Promise<import("./BlockNotification.js").BlockNotificationResolution[]>;
  /** 仅可信 Block 生命周期可注册专用执行资源；返回撤销函数。 */
  register_execution_profile(profile: import("./BlockExecutionProfile.js").BlockExecutionProfile): () => void;
  /** 停止后台 Session 的当前工作；等待停止请求完成，用于预算和关闭收口。 */
  stop_agent_session(input: {
    /** Session 所属真实 Agent。 */
    readonly agent_id: string;
    /** Session 的持久化分区。 */
    readonly type: string;
    /** Session 的稳定 ID。 */
    readonly session_id: string;
    /** 可选预期 Turn，避免迟到的取消停止后续工作。 */
    readonly turn_id?: string;
  }): Promise<void>;
  /** 读取 Session 和指定 Turn 的真实状态及持久化完成结果。 */
  read_agent_session(input: {
    /** Session 所属真实 Agent。 */
    readonly agent_id: string;
    /** Session 的持久化分区。 */
    readonly type: string;
    /** Session 的稳定 ID。 */
    readonly session_id: string;
    /** 指定 Turn；与 request_id 互斥。 */
    readonly turn_id?: string;
    /** prompt 时使用的稳定请求键；与 turn_id 互斥。 */
    readonly request_id?: string;
  }): Promise<import("./BlockExecutionProfile.js").BlockHostSessionState>;
  /** 列出宿主当前登记的 Agent。 */
  list_agents(): Promise<BlockHostAgent[]>;
  /** 列出宿主当前登记的 Workspace。 */
  list_workspaces(): Promise<BlockHostWorkspace[]>;
  /** 在指定 Agent 与 Workspace 上调用一个 Block action。 */
  invoke_agent_block(input: {
    /** 目标 Agent 的稳定 ID。 */
    readonly agent_id: string;
    /** 可选项目执行上下文；User / Agent 数据操作无需绑定项目。 */
    readonly workspace_id?: string;
    /** 目标 Block ID。 */
    readonly block_id: string;
    /** 目标 action ID。 */
    readonly action_id: string;
    /** 传递给 action 的可选 JSON 输入。 */
    readonly input?: BlockJsonValue;
  }): Promise<BlockJsonValue>;
  /** 为指定 Agent 创建 Session；Workspace 可省略，此时不注入项目上下文。 */
  create_agent_session(input: {
    /** 持有新 Session 的 Agent 稳定 ID。 */
    readonly agent_id: string;
    /** 普通 Session 的初始 Workspace，专用配置仅把它作为范围元数据。 */
    readonly workspace_id?: string;
    /** 是否明确继承 Agent 默认 Workspace；默认 false，专用配置禁止为 true。 */
    readonly inherit_workspace?: boolean;
    /** 宿主注册的专用执行配置标识；memory 来源必填 memory。 */
    readonly execution_profile_id?: string;
    /** 专用配置精确版本；选择专用配置时必填。 */
    readonly execution_profile_version?: number;
    /** 稳定 attempt 创建键；同键重试找回原 Session。 */
    readonly creation_key?: string;
    /** 新 Session 的业务类型、入口用途及创建关系。 */
    readonly type: import("@downcity/type").SessionType;
    /** 创建方定义的业务用途。 */
    readonly kind: string;
    /** 可信宿主绑定的派生来源。 */
    readonly parent?: import("@downcity/type").SessionParent;
  }): Promise<{ readonly session_id: string }>;
  /** 在指定 Agent 与 Workspace 上恢复或创建 Session，并提交一次用户输入。 */
  prompt_agent_session(input: {
    /** 可信宿主绑定的用户或执行对象，模型不能指定。 */
    readonly actor: import("@downcity/type").SessionPromptActor;
    /** 持有目标 Session 的 Agent 稳定 ID。 */
    readonly agent_id: string;
    /** 本次显式切换的 Workspace ID；省略时沿用 Session 当前上下文。 */
    readonly workspace_id?: string;
    /** 目标 Session 的稳定 ID。 */
    readonly session_id: string;
    /** Session 的持久化来源分区。 */
    readonly type: string;
    /** 同一 Session 内标识本次业务输入的稳定幂等键。 */
    readonly request_id?: string;
    /** 提交给 Session 的文本或结构化内容。 */
    readonly query: string | BlockSessionPromptContent[];
  }): Promise<BlockHostSessionTurn>;
  /**
   * 向原 Turn 投递可信后台结果；Block 身份由宿主绑定，不授予专用执行 Session 的控制权。
   * 同一 Block、Session 与 delivery_id 共用持久化幂等身份；失败可用原参数重试。
   */
  deliver_agent_session_result(input: {
    /** 原 Session 所属的真实 Agent 稳定标识。 */
    readonly agent_id: string;
    /** 原 Session 的持久化分区。 */
    readonly type: string;
    /** 原 Session 的稳定标识；必须已经存在。 */
    readonly session_id: string;
    /** 发起后台工作的原始 Turn；结果不能漂移到后续 Turn。 */
    readonly caller_turn_id: string;
    /** 当前 Block 在目标 Session 内唯一的稳定投递键，重试必须保持不变。 */
    readonly delivery_id: string;
    /** 要投递的非空文本摘要；与 context 二选一，正文由宿主封装为后台结果上下文。 */
    readonly text?: string;
    /** 要投递的结构化 JSON 上下文；与 text 二选一，由宿主序列化并标记来源 Block。 */
    readonly context?: BlockJsonObject;
  }): Promise<{
    /** delivered 表示原 Turn 已持久化接收（含幂等重试）；saved 表示未注入，结果仍须由调用方保存。 */
    readonly status: "delivered" | "saved";
  }>;
  /** 向指定 Agent 持有的既有 Session 追加一条外部 Assistant 消息。 */
  append_agent_session_message(input: {
    /** 持有目标 Session 的 Agent 稳定 ID。 */
    readonly agent_id: string;
    /** 本次显式注入的 Workspace ID；省略时沿用 Session 当前上下文。 */
    readonly workspace_id?: string;
    /** 目标 Session 的稳定 ID。 */
    readonly session_id: string;
    /** 目标 Session 的来源分区。 */
    readonly type: string;
    /** 要追加的纯文本消息。 */
    readonly text: string;
  }): Promise<void>;
  /** 读取 Session 当前执行目录，供附件路径解析等宿主行为使用。 */
  get_agent_session_workspace(input: {
    /** 持有 Session 的 Agent 稳定 ID。 */
    readonly agent_id: string;
    /** Session 的稳定 ID。 */
    readonly session_id: string;
    /** Session 的来源存储分区。 */
    readonly type: string;
  }): Promise<BlockHostWorkspace | undefined>;
  /** 精确读取 canonical user/agent 正文；SQL 排除工具与其他非正文字段。 */
  read_agent_session_text(input: import("@downcity/agent/contracts").SessionTextRead & {
    /** 正文实际所属的 Agent 身份。 */ readonly agent_id: string;
    /** 正文所属的 canonical Session 身份。 */ readonly session_id: string;
    /** Session 实际存储分区。 */ readonly type: string;
    /** 调用方绑定的 Workspace 身份；必须与 Session 一致。 */ readonly workspace_id?: string;
  }): Promise<import("@downcity/agent/contracts").SessionText | null>;
  /** 固定窗口的窄正文分页；不发起 Turn，不传输工具 Part。 */
  read_agent_session_text_page(input: import("@downcity/agent/contracts").SessionTextPageInput & {
    /** 正文实际所属的 Agent 身份。 */ readonly agent_id: string;
    /** 正文所属的 canonical Session 身份。 */ readonly session_id: string;
    /** Session 实际存储分区。 */ readonly type: string;
    /** 调用方绑定的 Workspace 身份；必须与 Session 一致。 */ readonly workspace_id?: string;
  }): Promise<import("@downcity/agent/contracts").SessionTextPage>;
  /** 精确读取已选择消息，可用于保留已授权原始来源，不扫描整个会话。 */
  read_agent_session_message(input: {
    /** 真实所属 Agent。 */ readonly agent_id: string;
    /** canonical Session 标识。 */ readonly session_id: string;
    /** 存储分区。 */ readonly type: string;
    /** 原始消息标识。 */ readonly message_id: string;
    /** 整条返回消息的 UTF-8 字节预算，上限 1 MiB。 */ readonly max_bytes?: number;
  }): Promise<BlockJsonObject | null>;
  /** 读取既有 Session 的 canonical 消息，供后台增量处理；不发起 turn。 */
  read_agent_session_messages(input: {
    /** Session 所属 Agent。 */
    readonly agent_id: string;
    /** Session 稳定标识。 */
    readonly session_id: string;
    /** Session 持久化来源分区。 */
    readonly type: string;
    /** 返回此 sequence 之前的消息，默认从最新边界开始。 */
    readonly before_sequence?: number;
    /** 返回此 sequence 之后的消息，用于固定来源起点。 */
    readonly after_sequence?: number;
    /** 固定来源终点，包含该 sequence。 */
    readonly through_sequence?: number;
    /** 单页消息数，默认 50，最大 100。 */
    readonly limit?: number;
    /** 单页 UTF-8 字节预算，默认 256 KiB，最大 1 MiB。 */
    readonly max_bytes?: number;
  }): Promise<import("./BlockExecutionProfile.js").BlockHostSessionMessagePage>;
  /** 使用系统默认应用打开 HTTP 或 HTTPS 地址。 */
  open_external(input: {
    /** 要打开的绝对 URL。 */
    readonly url: string;
  }): Promise<void>;
  /** 在系统文件管理器中显示一个绝对路径。 */
  show_item_in_folder(input: {
    /** 要显示的绝对文件路径。 */
    readonly path: string;
  }): Promise<void>;
  /** 把纯文本写入系统剪贴板。 */
  write_clipboard_text(input: {
    /** 要写入剪贴板的文本。 */
    readonly text: string;
  }): Promise<void>;
}

/** Block 对自身宿主动作的受限注册能力。 */
export interface BlockSelf {
  /** 显式执行后台工作并持有生命周期占用，必须等待实际工作结束；闭包只在 ready 时执行。 */
  background<TResult>(operation: () => Promise<TResult>): Promise<TResult>;
  /** 当前 Block 的稳定 ID。 */
  readonly id: string;
  /** 注册一个供 Block 页面及业务视图调用的业务动作。 */
  action(action: BlockHostAction): void;
  /** 注册一个供 Config 调用的配置动作。 */
  config_action(action: BlockConfigAction): void;
}

/** Block 加入 City 后在完整 City 生命周期内持有的稳定上下文。 */
export interface BlockLifecycleContext {
  /** 注册完成后用于发起独立确认；移除来源时取消，不能借此回答其他请求。 */
  readonly request_confirmation?: (title: string) => Promise<boolean>;
  /** 本次初始化的取消信号；移除与关闭即时触发，扩展应传播到 I/O 并等待实际清理结算。 */
  readonly abort_signal: AbortSignal;
  /** 受限 Downtown 资源路由；后台恢复必须显式传回持久化模型 binding_id。 */
  readonly downtown?: BlockDowntown;
  /** 当前 Block 的自身能力。 */
  readonly block: BlockSelf;
  /** 当前 Block 在 City 中唯一的结构化配置存储。 */
  readonly config: BlockConfigStore;
  /** 当前 Block 在 City 中唯一的私有存储。 */
  readonly storage: BlockStorage;
  /**
   * Downcity 用户级数据根目录。
   *
   * 关键点（中文）
   * - Agent 私有数据位于其 `agents/<agent-id>/` 下，例如技能目录与记忆目录。
   * - 这是容器事实，由 City 直接提供；Block 不应从自身存储路径向上推断。
   */
  readonly data_root_path: string;
  /** Block 独享的结构化日志器。 */
  readonly logger: BlockLogger;
  /** 已绑定当前 Block 身份的宿主通知发布能力。 */
  readonly notifications: BlockNotificationPublisher;
  /** 明确授权的宿主系统辅助能力。 */
  readonly system: BlockHostSystem;
}
