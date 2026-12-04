/** Payment 可更新策略；Provider、履约回调和持久化资源由启动配置持有。 */
import type { PaymentServiceOptions } from "../types.js";
export interface PaymentServiceRenew {
  /** 完整充值展示策略；省略关闭自由充值展示。 */
  topup_policy?: PaymentServiceOptions["topup_policy"];
  /** 下一代服务端金额转 Credits 函数；订单持久保存本次解析的权益。 */
  resolve_topup: PaymentServiceOptions["resolve_topup"];
}
