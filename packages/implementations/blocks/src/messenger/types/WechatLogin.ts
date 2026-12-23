/** 微信扫码宿主与 Renderer 之间的安全契约；不包含任何认证或回复令牌。 */
export interface WechatLoginView {
  /** 本机一次性扫码会话，保存时只提交该 ID。 */
  login_id: string;
  /** 等待扫码、已扫描、需输入数字、已确认及终态。 */
  state: "pending" | "scanned" | "verify_code" | "ready" | "expired" | "failed" | "cancelled";
  /** 宿主生成的二维码图片，不返回平台原始登录参数。 */
  qr_data_url: string;
  /** 会话绝对过期时间，毫秒。 */
  expires_at: number;
  /** 可展示的脱敏失败原因。 */
  error?: string;
  /** 确认后的 Bot 身份，用于用户核对。 */
  bot_id?: string;
}
