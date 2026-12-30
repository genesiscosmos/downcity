/**
 * CLI Downtown 用户鉴权交互类型。
 *
 * 关键点（中文）
 * - 登录 Provider 与状态机协议由 `@downcity/downtown` 的 Downtown 类型唯一拥有。
 * - 本模块只描述 CLI 自己的菜单选项，以及邮箱注册专用响应。
 */

/**
 * 登录方式。
 */
export type DowntownAuthMethod = "login" | "register" | `oauth:${string}` | `input:${string}`;

/**
 * CLI 登录菜单选项。
 */
export interface AuthOption {
  /**
   * 选项标题。
   */
  title: string;

  /**
   * 选项值。
   */
  value: DowntownAuthMethod;

  /**
   * 选项说明。
   */
  description: string;
}

/**
 * email register 结果。
 */
export interface RegisterResult {
  /**
   * 注册是否成功。
   */
  success?: boolean;

  /**
   * 服务端提示。
   */
  message?: string;

  /**
   * 验证 token。
   */
  verification_token?: string;

  /**
   * 用户 ID。
   */
  user_id?: string;

  /**
   * 服务端错误信息。
   */
  error?: string;
}

/**
 * email verify 结果。
 */
export interface VerifyResult {
  /** 仅确认邮箱归属成功；随后必须正常密码登录领取凭证。 */
  success?: boolean;

  /**
   * 服务端错误信息。
   */
  error?: string;
}

/** SDK 登录流程只请求指定的终端输入；凭据不作为登录结果返回。 */
export interface LoginTerminal {
  /** 从当前连接实际启用的方式中选择，取消时返回 null。 */
  choose: (choices: AuthOption[]) => Promise<DowntownAuthMethod | null>;
  /** 按步骤采集输入，密码与邮件校验码必须隐藏回显。 */
  read: (field: 'email' | 'password' | 'verification') => Promise<string>;
  /** 浏览器已打开，仅提示用户完成授权，不传递登录链接与令牌。 */
  browser: () => void;
}
