/**
 * 本地宿主的接收选项。它不属于可序列化 prompt，也不进入远程协议或模型参数。
 * 禁止恢复时，已有 canonical 输入但没有活动执行和初始完成日志的请求保留为中断。
 */
export interface SessionPromptOptions {
  /** 是否允许隐式恢复已接收的中断请求；可靠自动投递必须明确传 false。 */
  resume_interrupted?: boolean;
  /** 新命令进入 Session FIFO 后同步通知本地宿主；不代表已写入历史，也不提供尚未确定的 Turn ID。 */
  on_queued?: () => void;
}
