/** 冻结恢复现场校验失败的稳定原因；不通过异常文本猜测失效事实。 */
import type { SessionModelRetryReason } from "@downcity/type";

/** 只在已经核实输入、配置或检查点变化的边界创建。 */
export class SessionRecoveryInvalidation extends Error {
  constructor(
    /** 可供宿主翻译的已核实原因。 */
    readonly reason: SessionModelRetryReason,
    message: string,
  ) {
    super(message);
    this.name = "SessionRecoveryInvalidation";
  }
}
