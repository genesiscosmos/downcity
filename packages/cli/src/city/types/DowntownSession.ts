/**
 * Downtown 用户会话类型。
 *
 * 关键点（中文）
 * - 这些类型只描述 Downcity CLI 通过 Downtown 保存的用户登录态。
 * - Downtown 管理员配置不使用这些类型。
 */

/**
 * Downcity 保存的 Downtown User Session。
 */
export interface DowntownUserSession {
  /**
   * Downtown 地址。
   */
  downtown_url: string;


  /**
   * Downtown User ID。
   */
  user_id?: string;

  /**
   * 用户展示名称，例如 email 或 OAuth 标识。
   */
  user_label?: string;

  /**
   * Downtown User Token 明文。
   *
   * 说明（中文）
   * - 仅在权限受限的 Downcity 本地数据库中保存。
   * - CLI 状态输出只能展示是否存在，不输出明文。
   */
  user_token: string;
  /** 共享凭证仓储中的稳定登录 ID，运行时按此读取最新凭证。 */
  session_id?: string;

  /**
   * session 最后更新时间。
   */
  updated_at: string;
}

/**
 * Downtown 用户登录输入。
 */
export interface DowntownLoginInput {
  /** 当前登录调用绑定的交互端；引导页省略时使用内置提示。 */
  terminal: import('./DowntownAuth.js').LoginTerminal;
  /**
   * Downtown 地址。
   */
  downtown_url: string;
  /** 新 Town 登录由 owner 原子保存凭据；提供时旧登录流程不打开本地数据库。 */
  accept_credentials?: (credentials: import("@downcity/downtown").UserSessionCredentials) => void;
}
