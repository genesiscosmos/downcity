/**
 * City Block 包内运行时类型。
 *
 * 这些类型只描述 City 唯一 Registry 与 Block 生命周期记录，
 * 不属于用户公开 API。
 */

import type { InteractionHost } from "../../block/authoring/InstanceSecrets.js";
import type { Logger } from "@downcity/agent";
import type { BlockDowntown } from "@/block/types/BlockDowntown.js";
import type { CityRuntimeAccess } from "@/city/types/CityRuntimeAccess.js";
import type {
  CityBlockRegistration,
  BlockConfigAction,
  BlockDefinition,
  BlockHostAction,
  BlockLifecycleContext,
} from "@/block/index.js";
import type { CityBlockHost } from "@/city/types/CityBlock.js";
import type { StorageProvider } from "@/workspace/index.js";

/** City Block Runtime 创建参数。 */
export interface CityBlockRuntimeOptions extends InteractionHost {
  /** 本 City 唯一的交互服务，渠道授权随实例撤销。 */
  readonly interaction: import('../block/builtin/interaction/InteractionBlock.js').InteractionBlock;
  /** 仅对动作执行校验当前 Session 的交付归属，系统提示、读取配置等路径不触发。 */
  readonly check_action?: (block: string, action: string, site: import("@/block/index.js").BlockCallSite) => Promise<void>;
  /** Block 发布或撤销后，让 Agent 重新检查依赖的观察来源。 */
  readonly sources_changed?: () => void;
  /** 拥有当前运行时的 City 稳定标识。 */
  readonly city_id: string;
  /** City 为 Block 私有数据提供的底层存储。 */
  readonly storage: StorageProvider;
  /** 由组合根选定的用户资料端口，不向 Block 暴露数据库。 */
  readonly user: import("./CityEnvironment.js").CityUserProfile;
  /** City 提供的受限 Downtown 模型与 Service 路由；执行时由 Downtown 验证来源绑定。 */
  readonly downtown?: BlockDowntown;
  /** Block Runtime 所需的 City 内部事实源访问能力。 */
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
  readonly host?: CityBlockHost;
}

/** City 内唯一 Block 实例的生命周期记录。 */
export interface CityBlockRecord {
  /** Block 稳定 ID。 */
  readonly block_id: string;
  /**
   * Block 注册元数据。
   *
   * 关键点（中文）：`refresh` 会原地替换它，因此不是 readonly。
   */
  registration: CityBlockRegistration;
  /**
   * City 持有的唯一 Block 实例。
   *
   * 关键点（中文）：`refresh` 只替换定义本身，不重建日志器、上下文与存储作用域，
   * 也不重新执行 `initialize`；持有长期资源的 Block 应走 remove + add。
   */
  block: BlockDefinition;
  /** Block 私有日志器。 */
  readonly logger: Logger;
  /** Block 初始化与释放共享的 City 级稳定上下文。 */
  readonly lifecycle_context: BlockLifecycleContext;
  /** Block 页面及业务视图使用的 action。 */
  readonly host_actions: Map<string, BlockHostAction>;
  /** Block 唯一配置 action。 */
  readonly config_actions: Map<string, BlockConfigAction>;
  /** 本次初始化的可取消句柄，提交时即登记以覆盖排队中的初始化。 */
  readonly initialization_abort: AbortController;
  /** Block 初始化完成的唯一 Promise。 */
  ready: Promise<void>;
  /** 当前仍在执行的宿主管理 action 数量。 */
  active_host_calls: number;
  /** 存在宿主管理 action 时等待全部调用收口的 Promise。 */
  host_calls_idle?: Promise<void>;
  /** 最后一个宿主管理 action 收口时兑现等待 Promise。 */
  resolve_host_calls_idle?: () => void;
  /** Block 是否已经进入需要释放的生命周期。 */
  lifecycle_active: boolean;
  /** 批量接管期间不进入公开目录、实例查询及宿主调用。 */
  staged?: boolean;
  /** Block 当前可观察状态。 */
  state: "initializing" | "ready" | "error" | "disposing" | "cleanup_failed";
  /** Block 加入 City 的时间戳。 */
  readonly registered_at: number;
  /** Block 状态最近更新时间戳。 */
  updated_at: number;
  /** Block 最近一次初始化错误。 */
  last_error?: string;
  /** 初始化原始失败；后续清理失败仍保留该原因。 */
  initialization_error?: unknown;
  /** 首次清理失败的原始异常，实例及存储上下文继续保留以便重试。 */
  cleanup_error?: unknown;
}
