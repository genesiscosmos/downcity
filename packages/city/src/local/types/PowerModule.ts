/** Power作者的单入口协议；Agent 定义只提供行为，身份和存储始终由宿主分配。 */
import type { AgentOptions } from "@downcity/agent";
import type { ModelClient } from "@downcity/type";
import type { Downtown } from "@downcity/downtown";
import type { PowerDefinition } from "../../power/index.js";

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
  behavior: Pick<AgentOptions, "instruction" | "tools" | "hooks" | "session_class" | "session_composer" | "model">;
}

/** 标准 Downtown 的稳定条目身份由作者实例提供。 */
export type PowerSourceDowntown = Downtown;

/** Power Power 直接复用通用多协议 Renderer 声明。 */
export interface SourcePowerDefinition extends PowerDefinition {}

/** 内部能力所有权记录；作者默认导出唯一 Power，其余为具名附属导出。 */
export interface PowerModule {
  /** 唯一默认 Power 的内部列表，稳定 ID 与目录保持一致。 */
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

/** 唯一默认导出是一个 Power 实例或返回该实例的配置工厂。 */
export type PowerSourceEntry = PowerDefinition | ((context: PowerSourceContext) => PowerDefinition | Promise<PowerDefinition>);
