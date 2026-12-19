/**
 * City Power 包内运行时类型。
 *
 * 这些类型只描述 City 唯一 Registry 与 Power 生命周期记录，
 * 不属于用户公开 API。
 */

import type { Logger } from "@downcity/agent";
import type { PowerTown } from "@/power/types/PowerTown.js";
import type { CityRuntimeAccess } from "@/city/types/CityRuntimeAccess.js";
import type {
  CityPowerRegistration,
  PowerConfigAction,
  PowerDefinition,
  PowerHostAction,
  PowerLifecycleContext,
} from "@/power/index.js";
import type { CityPowerHost } from "@/city/types/CityPower.js";
import type { StorageProvider } from "@/workspace/index.js";

/** City Power Runtime 创建参数。 */
export interface CityPowerRuntimeOptions {
  /** 仅对动作执行校验当前 Session 的交付归属，系统提示、读取配置等路径不触发。 */
  readonly check_action?: (power: string, action: string, site: import("@/power/index.js").PowerCallSite) => Promise<void>;
  /** Power 发布或撤销后，让 Agent 重新检查依赖的观察来源。 */
  readonly sources_changed?: () => void;
  /** 拥有当前运行时的 City 稳定标识。 */
  readonly city_id: string;
  /** City 为 Power 私有数据提供的底层存储。 */
  readonly storage: StorageProvider;
  /** 由组合根选定的用户资料端口，不向 Power 暴露数据库。 */
  readonly user: import("./CityEnvironment.js").CityUserProfile;
  /** City 提供的受限 Town 模型与 Service 路由；执行时由 Town 验证来源绑定。 */
  readonly town?: PowerTown;
  /** Power Runtime 所需的 City 内部事实源访问能力。 */
  readonly runtime_access: Pick<
    CityRuntimeAccess,
    | "get_agent"
    | "list_agents"
    | "list_groups"
    | "list_workspaces"
    | "list_notification_workspace_ids"
    | "require_workspace"
    | "enter_workspace"
  >;
  /** City 可选的平台宿主能力。 */
  readonly host?: CityPowerHost;
}

/** City 内唯一 Power 实例的生命周期记录。 */
export interface CityPowerRecord {
  /** Power 稳定 ID。 */
  readonly power_id: string;
  /**
   * Power 注册元数据。
   *
   * 关键点（中文）：`refresh` 会原地替换它，因此不是 readonly。
   */
  registration: CityPowerRegistration;
  /**
   * City 持有的唯一 Power 实例。
   *
   * 关键点（中文）：`refresh` 只替换定义本身，不重建日志器、上下文与存储作用域，
   * 也不重新执行 `initialize`；持有长期资源的 Power 应走 remove + add。
   */
  power: PowerDefinition;
  /** Power 私有日志器。 */
  readonly logger: Logger;
  /** Power 初始化与释放共享的 City 级稳定上下文。 */
  readonly lifecycle_context: PowerLifecycleContext;
  /** Power 页面及业务视图使用的 action。 */
  readonly host_actions: Map<string, PowerHostAction>;
  /** Power 唯一配置 action。 */
  readonly config_actions: Map<string, PowerConfigAction>;
  /** 本次初始化的可取消句柄，提交时即登记以覆盖排队中的初始化。 */
  readonly initialization_abort: AbortController;
  /** Power 初始化完成的唯一 Promise。 */
  ready: Promise<void>;
  /** 当前仍在执行的宿主管理 action 数量。 */
  active_host_calls: number;
  /** 存在宿主管理 action 时等待全部调用收口的 Promise。 */
  host_calls_idle?: Promise<void>;
  /** 最后一个宿主管理 action 收口时兑现等待 Promise。 */
  resolve_host_calls_idle?: () => void;
  /** Power 是否已经进入需要释放的生命周期。 */
  lifecycle_active: boolean;
  /** 批量接管期间不进入公开目录、实例查询及宿主调用。 */
  staged?: boolean;
  /** Power 当前可观察状态。 */
  state: "initializing" | "ready" | "error" | "disposing" | "cleanup_failed";
  /** Power 加入 City 的时间戳。 */
  readonly registered_at: number;
  /** Power 状态最近更新时间戳。 */
  updated_at: number;
  /** Power 最近一次初始化错误。 */
  last_error?: string;
  /** 初始化原始失败；后续清理失败仍保留该原因。 */
  initialization_error?: unknown;
  /** 首次清理失败的原始异常，实例及存储上下文继续保留以便重试。 */
  cleanup_error?: unknown;
}
