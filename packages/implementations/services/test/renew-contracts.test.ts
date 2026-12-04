/** 内置服务 renew 类型检查；仅验证公开字段，不实际执行。 */
import { AccountsService, CreditsService, FeedbackService, OrganizationsService, PaymentService, UsageService, type AccountsServiceRenew, type PaymentServiceRenew } from "../src/index.js";
function check(accounts: AccountsService, credits: CreditsService, feedback: FeedbackService, organizations: OrganizationsService, payment: PaymentService, usage: UsageService): void {
  const account_policy: AccountsServiceRenew = { token_ttl: "1h", trusted_web_callbacks: ["https://example.com/callback"] };
  const payment_policy: PaymentServiceRenew = { resolve_topup: () => ({ credits: 100 }) };
  void accounts.renew(account_policy); void payment.renew(payment_policy); void organizations.renew({ max_organizations_per_user: 3 });
  // @ts-expect-error 认证 Provider 启动固定
  void accounts.renew({ providers: [] });
  // @ts-expect-error 履约回调启动固定
  void payment.renew({ ...payment_policy, on_paid: async () => {} });
  // @ts-expect-error Reader 必须整组提供
  void usage.renew({ ai_usage_reader: {} });
  // @ts-expect-error 无配置服务不接受 renew 输入
  void credits.renew({});
  // @ts-expect-error 无配置服务不接受 renew 输入
  void feedback.renew({});
}
void check;
