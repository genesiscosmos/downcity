/** 错误展示的宿主端口；动作描述不携带执行授权。 */
import type { SessionAgentErrorPart, SessionModelRetry } from "@downcity/type";

/** 共享错误行及独立 Chat 使用相同的权威执行许可。 */
export interface ChatRecoveryProps {
  /** 关联当前错误的权威运行态。 */
  model_retry?: SessionModelRetry;
  /** 宿主当前队列及生命周期允许提交。 */
  can_retry?: boolean;
  /** 提交原模型步骤，服务端负责权威校验。 */
  retry_message?(message_id: string): Promise<void>;
  /** 重试按钮文案，默认 Retry。 */
  retry_label?: string;
}

/** 一个 canonical 错误及其展示端口。 */
export interface SessionErrorRecoveryProps extends ChatRecoveryProps {
  /** 原消息身份。 */
  message_id: string;
  /** 持久错误事实；错误与按钮同时显示，执行许可来自权威运行态。 */
  part: SessionAgentErrorPart;
}
