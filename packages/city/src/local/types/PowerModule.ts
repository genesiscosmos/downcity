/** Power作者的单入口协议；Agent 定义只提供行为，身份和存储始终由宿主分配。 */
import type { AgentBehavior } from "@downcity/agent";
import type { ModelClient } from "@downcity/type";
import type { Downtown } from "@downcity/downtown";
import type { PowerAction, PowerContext, PowerDefinition, PowerJsonValue, PowerLifecycleContext } from "../../power/index.js";

/** 请求宿主补齐配置的字段，秘密值不进入普通配置记录。 */
export interface PowerSourceConfigurationField {
  /** 当前版本字段稳定键。 */
  name: string;
  /** 一句话用途。 */
  description: string;
  /** 是否经宿主私密存储访问。 */
  secret?: boolean;
}

/** 可复用 Agent 行为定义，支持创建多个宿主身份。 */
export interface PowerSourceAgentDefinition {
  /** Power内稳定定义 ID。 */
  id: string;
  /** 定义的展示名。 */
  name: string;
  /** 创建界面可展示的短说明。 */
  description?: string;
  /** 行为配置；不允许覆盖宿主 ID、存储与 Workspace。 */
  behavior: AgentBehavior;
}

/** 标准 Downtown 的稳定条目身份由作者实例提供。 */
export type PowerSourceDowntown = Downtown;

/** 由来源模块绑定目录身份后的能力定义。 */
export interface SourcePowerDefinition extends PowerDefinition {}

/** 内部能力所有权记录；目录贡献唯一 Power，附属导出共用同一装载代次。 */
export interface PowerModule {
  /** 唯一目录 Power 的内部列表，稳定 ID 与目录保持一致。 */
  powers?: readonly SourcePowerDefinition[];
  /** 可创建的 Agent 行为，不自动实例化。 */
  agents?: readonly PowerSourceAgentDefinition[];
  /** 标准文本模型实例；必须声明有效上下文容量。 */
  models?: readonly ModelClient[];
  /** 标准连接实例；不自动切换登录或对外监听。 */
  downtowns?: readonly PowerSourceDowntown[];
}

/** Power执行能获取的最小上下文，不暴露账户库或宿主数据库。 */
export interface PowerSourceContext {
  /** 当前稳定Power 身份。 */
  power_id: string;
  /** 本次快照绑定的普通配置。 */
  config: Readonly<Record<string, unknown>>;
  /** 跨重新加载保留的Power数据路径。 */
  data_path: string;
  /** 加载阶段取消信号。 */
  signal: AbortSignal;
  /** 读取本Power当前快照绑定的秘密版本。 */
  secrets: { /** 读取当前Power及快照绑定的秘密值。 */ get: (name: string) => Promise<string | undefined> };
  /** 声明一次结构化配置需求。 */
  require_configuration: (fields: readonly PowerSourceConfigurationField[]) => never;
  /** 登记普通资源的逆序清理回调，资源键避免重复清理 SDK 资源。 */
  on_dispose: (callback: () => void | Promise<void>, resource?: object) => void;
}

/** 无框架依赖的短动作，隐式按写操作逐次审批；显式描述权限使用 PowerAction。 */
export type PowerSourceAction = (input: PowerJsonValue, context: PowerContext) => PowerJsonValue | Promise<PowerJsonValue>;

/** 受信本地源码的具名导出。模块 ID 来自目录，加载期配置只在 initialize 显式传入。 */
export interface PowerSourceEntry extends Omit<PowerDefinition, "name" | "title" | "description" | "actions" | "initialize">, Omit<PowerModule, "powers"> {
  /** 可选展示标题，缺省使用目录 ID。 */
  readonly title?: string;
  /** 可选说明，缺省为空。 */
  readonly description?: string;
  /** 公开动作；函数接收业务参数及本次调用上下文。 */
  readonly actions?: Readonly<Record<string, PowerAction | PowerSourceAction>>;
  /** 模块资源的创建入口；第二参数用于明确声明配置需求与读取来源密钥。 */
  initialize?(context: PowerLifecycleContext, source: PowerSourceContext): void | Promise<void>;
}
