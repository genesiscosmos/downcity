/**
 * City Block 所有权与运行时协议。
 *
 * 一个 City 中每个 Block ID 只对应一个实例。City 负责实例的生命周期与执行快照；
 * 所有已注册 Agent 自动获得 City 的全部 Block。
 */

import type { Hono } from "hono";
import type { CityBlockBatch } from "./CityBlockBatch.js";
import type {
  CityBlockRegistration,
  BlockDefinition,
  BlockJsonObject,
  BlockJsonValue,
  BlockConfigStore,
  BlockSnapshot,
} from "@/block/index.js";
import type { AgentBlockRuntime } from "@/block/types/BlockExecutionRuntime.js";

/** City 构造期接受的单个 Block 输入。 */
export type CityBlockInput = BlockDefinition | CityBlockRegistration;

/** City 构造期接受的 Block 集合。 */
export type CityBlockCollection =
  | readonly CityBlockInput[]
  | Readonly<Record<string, CityBlockInput>>;

/** City 对外暴露的 Block 集合。 */
export interface CityBlocks {
  /** 宿主短暂固定资源所有者集合以复核删除；在途变更直接拒绝，释放函数幂等。 */
  guard_membership(): () => void;

  /**
   * 向 City 添加唯一 Block 实例或带 UI 元数据的注册项，并等待初始化完成。
   *
   * 关键点（中文）
   * - ID 已存在且传入的不是同一实例时拒绝：替换定义请用 `refresh`。
   * - 本方法会执行 `initialize`，因此适合首次登记或持有长期资源的 Block。
   */
  add(input: CityBlockInput): Promise<void>;

  /** Prepare, verify and register a local Block directory, or scan an explicit blocks root. */
  load_directory(directory: string): Promise<void>;

  /** Rebuild changed editable sources and switch the runtime after closing its call gate. */
  reload(block_id: string): Promise<void>;

  /** 接管整批实例但保持不可见；调用方完成所有导出校验后初始化并同步发布。 */
  prepare(inputs: readonly CityBlockInput[]): CityBlockBatch;

  /**
   * 原地替换同 ID Block 的定义，并重新发布工具面。
   *
   * 关键点（中文）
   * - ID 不存在时等价于 `add`（仍会执行 `initialize`）。
   * - ID 已存在时只替换定义：不重新执行 `initialize`，不释放旧实例，
   *   也不重建日志器、配置与存储作用域。
   * - 因为不释放旧实例，只适用于不持有长期资源的 Block（如把外部工具清单
   *   投影为动作的连接器）。持有子进程、连接、计时器的 Block 必须走
   *   `remove` → `add`，由生命周期链完成 `dispose` 与调用收口。
   * - 用途是工具面原地变更：避免先删后建造成的工具空洞与并发调用失败。
   */
  refresh(input: CityBlockInput, expected?: BlockDefinition): Promise<void>;

  /** 立即请求初始化取消，撤销新调用能力，再等待初始化和宿主管理调用及清理结算。 */
  remove(block_id: string, expected?: BlockDefinition): Promise<boolean>;

  /** 队列外同步请求指定或全部在途初始化取消；仍须等待 add/remove/close 的真实结算。 */
  cancel_initialization(block_id?: string): void;

  /** 返回 City 当前全部 Block 状态快照。 */
  snapshots(): BlockSnapshot[];

  /** 获取 City 当前持有的唯一 Block 实例。 */
  get(block_id: string): BlockDefinition | null;

  /** 返回指定 Agent/Workspace 的 Block 直接调用面。 */
  scope(input: {
    /** 当前调用所属 Agent 的稳定标识。 */
    readonly agent_id: string;
    /** 当前调用所属 Workspace 的稳定标识。 */
    readonly workspace_id: string;
  }): AgentBlockRuntime;

  /** 向指定应用注册一个 Agent/Workspace 下的 Block HTTP 路由。 */
  register_http_routes(
    app: Hono,
    input: {
      /** 当前请求所属 Agent 的稳定标识。 */
      readonly agent_id: string;
      /** 当前请求所属 Workspace 的稳定标识。 */
      readonly workspace_id: string;
    },
  ): void;

  /** 调用 Block 在 initialize 阶段注册的宿主管理 action。 */
  invoke(block_id: string, action_id: string, input?: BlockJsonValue): Promise<BlockJsonValue>;

  /** 调用 Block 注册的配置 action。 */
  invoke_config(
    block_id: string,
    action_id: string,
    input?: BlockJsonValue,
  ): Promise<BlockJsonValue>;

  /**
   * 等待当前已提交的 Block 激活与移除操作全部结束。
   *
   * 关键点（中文）：这是观察入口，不是执行屏障；它不阻塞任何 Block 调用，
   * 只供测试与需要在启动后确认注册结果的宿主使用。
   */
  settled(): Promise<void>;
}

/** City Block 生命周期需要宿主提供的平台能力。 */
export interface CityBlockHost {
  /** 宿主仅在绑定时决定是否授予渠道能力，默认拒绝。直接注册可传入 WeakSet。 */
  readonly channel_instances?: {
    /** 核验当前对象；安装工程附带由 City 提供的身份，直接注册时为 null。 */
    has(instance: BlockDefinition, scope: {
      /** 本次安装的 UUID；移除后重新安装会变化。 */ readonly installation: string;
      /** City 校验过的完整工程版本摘要，不能由业务类自行声明。 */ readonly version: string;
    } | null): boolean;
  };
  /** 宿主按 City、Block 和持久实例身份隔离凭据。未配置时不回退到明文文件。 */
  secrets?(scope: {
    /** 当前 Block 的公开名称，仅用于展示与区分产品注册。 */ readonly block_id: string;
    /** 原生工程为稳定安装 UUID；产品直接注册为 null，由宿主管理该注册的身份。 */ readonly installation: string | null;
  }): import("../../block/index.js").SecretVault | undefined;
  /** 对来自已发布消息的单条命令逐次征得用户确认；缺失时不开放命令按钮。 */
  confirm_view_shell?(input: {
    /** 实际运行目标。 */ readonly target: "sandbox" | "host";
    /** 执行目录。 */ readonly cwd: string;
    /** 即将交给 Shell 的完整命令。 */ readonly cmd: string;
  }): Promise<boolean>;
  /** 用户在正式消息中触发的 Block Action 审批；仅对本次点击生效。 */
  confirm_view_action?: import("@/block/types/BlockCallSite.js").BlockCallSite["confirm_view_action"];
  /** Product-owned directory adapter; core never scans a user home implicitly. */
  directory?: {
    /** Load a Block or explicit collection root and complete registration. */
    load_directory(directory: string): Promise<void>;
    /** Build changed sources and replace the registered runtime safely. */
    reload(block_id: string): Promise<void>;
  };
  /** 返回指定 Block 的唯一配置存储端口。 */
  config?(block_id: string): BlockConfigStore;
  /** 使用系统默认应用打开 HTTP(S) URL。 */
  open_external?(url: string): Promise<void>;
  /** 在平台文件管理器中显示绝对路径。 */
  show_item_in_folder?(path: string): Promise<void>;
  /** 写入平台剪贴板文本。 */
  write_clipboard_text?(text: string): Promise<void>;
}
