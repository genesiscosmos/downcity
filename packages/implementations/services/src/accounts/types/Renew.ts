/** Accounts 可更新安全策略；认证实例、Provider 和签名资源启动固定。 */
export interface AccountsServiceRenew {
  /** 新签发用户 Token 的时长，s/m/h/d 格式且不超过 30d；省略使用 Downtown 默认。 */
  token_ttl?: string;
  /** 完整的精确 Web OAuth 回调白名单；省略为空，拒绝 Web 回调。 */
  trusted_web_callbacks?: readonly string[];
}
