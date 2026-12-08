/** 只读Session配置快照，允许归档浏览但不授予执行、模型切换或审批能力。 */
import type { SessionExecutionProfileReference } from "../agent/SessionExecutionProfile.js";

/** 配置与消息页独立读取，不恢复执行上下文。 */
export interface SessionReadConfiguration {
  /** 不可变执行配置引用，仅作为持久化事实展示。 */
  execution_profile?: SessionExecutionProfileReference;
}
