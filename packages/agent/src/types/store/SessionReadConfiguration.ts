/** 只读Session配置快照，允许归档浏览但不授予执行、模型切换或审批能力。 */
import type { SessionExecutionProfileReference } from "../agent/SessionExecutionProfile.js";

/** 配置与消息页独立读取，不恢复执行上下文。 */
export interface SessionReadConfiguration {
  /** 会话自己的选模配置，省略时跟随 Agent，不公开授权。 */
  model?: import("@downcity/type").ModelConfig;
  /** 会话的独立窗口策略，auto 跳过上级限制。 */
  context_window?: import("@downcity/type").ContextWindowPolicy;
  /** 不可变执行配置引用，仅作为持久化事实展示。 */
  execution_profile?: SessionExecutionProfileReference;
}
