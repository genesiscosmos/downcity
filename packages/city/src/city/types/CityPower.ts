/**
 * City Power 所有权与运行时协议。
 *
 * 一个 City 中每个 Power ID 只对应一个实例。City 负责实例的生命周期与执行快照；
 * 所有已注册 Agent 自动获得 City 的全部 Power。
 */

import type { Hono } from "hono";
import type { CityPowerBatch } from "./CityPowerBatch.js";
import type {
  CityPowerRegistration,
  PowerDefinition,
  PowerJsonObject,
  PowerJsonValue,
  PowerConfigStore,
  PowerSnapshot,
} from "@/power/index.js";
import type { AgentPowerRuntime } from "@/power/types/PowerExecutionRuntime.js";

/** City 构造期接受的单个 Power 输入。 */
export type CityPowerInput = PowerDefinition | CityPowerRegistration;

/** City 构造期接受的 Power 集合。 */
export type CityPowerCollection =
  | readonly CityPowerInput[]
  | Readonly<Record<string, CityPowerInput>>;

/** City 对外暴露的 Power 集合。 */
export interface CityPowers {
  /** 宿主短暂固定资源所有者集合以复核删除；在途变更直接拒绝，释放函数幂等。 */
  guard_membership(): () => void;

  /**
   * 向 City 添加唯一 Power 实例或带 UI 元数据的注册项，并等待初始化完成。
   *
   * 关键点（中文）
   * - ID 已存在且传入的不是同一实例时拒绝：替换定义请用 `refresh`。
   * - 本方法会执行 `initialize`，因此适合首次登记或持有长期资源的 Power。
   */
  add(input: CityPowerInput): Promise<void>;

  /** Prepare, verify and register a local Power directory, or scan an explicit powers root. */
  load_directory(directory: string): Promise<void>;

  /** Rebuild changed editable sources and switch the runtime after closing its call gate. */
  reload(power_id: string): Promise<void>;

  /** 接管整批实例但保持不可见；调用方完成所有导出校验后初始化并同步发布。 */
  prepare(inputs: readonly CityPowerInput[]): CityPowerBatch;

  /**
   * 原地替换同 ID Power 的定义，并重新发布工具面。
   *
   * 关键点（中文）
   * - ID 不存在时等价于 `add`（仍会执行 `initialize`）。
   * - ID 已存在时只替换定义：不重新执行 `initialize`，不释放旧实例，
   *   也不重建日志器、配置与存储作用域。
   * - 因为不释放旧实例，只适用于不持有长期资源的 Power（如把外部工具清单
   *   投影为动作的连接器）。持有子进程、连接、计时器的 Power 必须走
   *   `remove` → `add`，由生命周期链完成 `dispose` 与调用收口。
   * - 用途是工具面原地变更：避免先删后建造成的工具空洞与并发调用失败。
   */
  refresh(input: CityPowerInput, expected?: PowerDefinition): Promise<void>;

  /** 立即请求初始化取消，撤销新调用能力，再等待初始化和宿主管理调用及清理结算。 */
  remove(power_id: string, expected?: PowerDefinition): Promise<boolean>;

  /** 队列外同步请求指定或全部在途初始化取消；仍须等待 add/remove/close 的真实结算。 */
  cancel_initialization(power_id?: string): void;

  /** 返回 City 当前全部 Power 状态快照。 */
  snapshots(): PowerSnapshot[];

  /** 获取 City 当前持有的唯一 Power 实例。 */
  get(power_id: string): PowerDefinition | null;

  /** 返回指定 Agent/Workspace 的 Power 直接调用面。 */
  scope(input: {
    /** 当前调用所属 Agent 的稳定标识。 */
    readonly agent_id: string;
    /** 当前调用所属 Workspace 的稳定标识。 */
    readonly workspace_id: string;
  }): AgentPowerRuntime;

  /** 向指定应用注册一个 Agent/Workspace 下的 Power HTTP 路由。 */
  register_http_routes(
    app: Hono,
    input: {
      /** 当前请求所属 Agent 的稳定标识。 */
      readonly agent_id: string;
      /** 当前请求所属 Workspace 的稳定标识。 */
      readonly workspace_id: string;
    },
  ): void;

  /** 调用 Power 在 initialize 阶段注册的宿主管理 action。 */
  invoke(power_id: string, action_id: string, input?: PowerJsonValue): Promise<PowerJsonValue>;

  /** 调用 Power 注册的配置 action。 */
  invoke_config(
    power_id: string,
    action_id: string,
    input?: PowerJsonValue,
  ): Promise<PowerJsonValue>;

  /**
   * 等待当前已提交的 Power 激活与移除操作全部结束。
   *
   * 关键点（中文）：这是观察入口，不是执行屏障；它不阻塞任何 Power 调用，
   * 只供测试与需要在启动后确认注册结果的宿主使用。
   */
  settled(): Promise<void>;
}

/** City Power 生命周期需要宿主提供的平台能力。 */
export interface CityPowerHost {
  /** 对来自已发布消息的单条命令逐次征得用户确认；缺失时不开放命令按钮。 */
  confirm_view_shell?(input: {
    /** 实际运行目标。 */ readonly target: "sandbox" | "host";
    /** 执行目录。 */ readonly cwd: string;
    /** 即将交给 Shell 的完整命令。 */ readonly cmd: string;
  }): Promise<boolean>;
  /** Product-owned directory adapter; core never scans a user home implicitly. */
  directory?: {
    /** Load a Power or explicit collection root and complete registration. */
    load_directory(directory: string): Promise<void>;
    /** Build changed sources and replace the registered runtime safely. */
    reload(power_id: string): Promise<void>;
  };
  /** 返回指定 Power 的唯一配置存储端口。 */
  config?(power_id: string): PowerConfigStore;
  /** 使用系统默认应用打开 HTTP(S) URL。 */
  open_external?(url: string): Promise<void>;
  /** 在平台文件管理器中显示绝对路径。 */
  show_item_in_folder?(path: string): Promise<void>;
  /** 写入平台剪贴板文本。 */
  write_clipboard_text?(text: string): Promise<void>;
}
