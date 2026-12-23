/** QQ 扫码会话的公开投影。二维码原始链接、扫码用户和 App Secret 仅由宿主持有。 */
export interface QqLoginView {
  /** 宿主生成的一次性扫码会话 ID，用于查询、取消和提交。 */
  login_id: string;
  /** pending 包含获取及自动刷新二维码；mismatch 表示扫码的机器人与原账号不符。 */
  state: "pending" | "ready" | "mismatch" | "failed" | "expired" | "cancelled";
  /** 仅等待扫码时提供宿主生成的二维码图片，刷新间隙为空。 */
  qr_data_url: string;
  /** 整个扫码会话的绝对截止时间（Unix 毫秒），刷新二维码不延长有效期。 */
  expires_at: number;
  /** 手机确认后用于核对的机器人 App ID，不能作为提交凭据。 */
  app_id?: string;
}
