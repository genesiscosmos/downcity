/** Messenger Bot Account 配置与 Desktop 投影类型。 */

/** Messenger Power 支持的平台类型。 */
export type MessengerProvider = "telegram" | "feishu" | "wechat" | "qq";

/** 一个 Bot Account 的公共配置。 */
export interface MessengerAccountBaseConfig {
  /** Bot Account 内部稳定 ID。 */
  account_id: string;
  /** 用户在 Desktop 中看到的名称。 */
  name: string;
  /** 当前账号所属平台。 */
  provider: MessengerProvider;
  /** 是否在 City 启动后连接并处理消息。 */
  enabled: boolean;
  /**
   * 新 Conversation 默认路由到的 Agent。
   *
   * 说明（中文）
   * - 可选：仅作为新 Conversation 的初始绑定，不是 Account 的身份。
   * - 已有 Conversation 始终沿用自身记录的 agent_id，不受此处改动影响。
   * - 缺失时仅在 City 中 Agent 唯一的情况下自动选用。
   */
  agent_id?: string;
}

/** Telegram Bot Account 配置。 */
export interface TelegramAccountConfig extends MessengerAccountBaseConfig {
  /** 当前账号的平台类型。 */
  provider: "telegram";
  /** Telegram Bot API Token。 */
  bot_token: string;
}

/** Feishu/Lark Bot Account 配置。 */
export interface FeishuAccountConfig extends MessengerAccountBaseConfig {
  /** 当前账号的平台类型。 */
  provider: "feishu";
  /** Feishu/Lark App ID。 */
  app_id: string;
  /** Feishu/Lark App Secret。 */
  app_secret: string;
  /** Open API 域名。 */
  domain?: string;
}

/** QQ 开放平台机器人，扫码和手动填写使用同一持久化格式。 */
export interface QqAccountConfig extends MessengerAccountBaseConfig {
  /** 通过 QQ 官方网关接收单聊及群主允许的群消息。 */
  provider: "qq";
  /** QQ 开放平台分配的机器人身份，创建后不可修改。 */
  app_id: string;
  /** 仅在宿主用于换取短期访问令牌，不进入账号视图。 */
  app_secret: string;
}

/** 个人微信 ClawBot / iLink 账号；凭据仅允许宿主扫码流程写入。 */
export interface WechatAccountConfig extends MessengerAccountBaseConfig {
  /** 微信私聊平台。 */
  provider: "wechat";
  /** 宿主私存的 iLink Bot 令牌。 */
  bot_token: string;
  /** 登录返回的稳定 Bot 身份，重新登录必须保持一致。 */
  bot_id: string;
  /** 经过 HTTPS 与域名验证的账号 API 根地址。 */
  base_url: string;
  /** 扫码用户的平台标识，不承担准入授权。 */
  user_id?: string;
}

/** Messenger Power 持久化的一个 Bot Account 配置。 */
export type MessengerAccountConfig =
  | TelegramAccountConfig
  | FeishuAccountConfig
  | QqAccountConfig
  | WechatAccountConfig;

/** Messenger Power 唯一配置。 */
export interface MessengerAccountsConfig {
  /** 当前 City 中配置的全部 Bot Account。 */
  accounts: MessengerAccountConfig[];
}

/** Bot Connector 对 Desktop 暴露的连接状态。 */
export type MessengerAccountConnectionState =
  | "connected"
  | "connecting"
  | "disconnected"
  | "error"
  | "disabled";

/** Desktop 可以读取的 Bot Account 安全投影。 */
export interface MessengerAccountView {
  /** Bot Account 内部稳定 ID。 */
  account_id: string;
  /** 用户可见名称。 */
  name: string;
  /** 当前账号所属平台。 */
  provider: MessengerProvider;
  /** 当前账号是否启用。 */
  enabled: boolean;
  /** 新 Conversation 默认使用的 Agent ID；未配置时省略。 */
  agent_id?: string;
  /** 必需的平台凭据是否已经配置完整。 */
  credential_configured: boolean;
  /** 当前 Connector 状态。 */
  connection_state: MessengerAccountConnectionState;
  /** 最近一次连接错误。 */
  last_error?: string;
  /** 非敏感平台设置中的 App ID。 */
  app_id?: string;
  /** Feishu/Lark Open API 域名。 */
  domain?: string;
  /** 微信 Bot 稳定身份，不包含 token 或回复上下文。 */
  bot_id?: string;
}

/** Desktop 创建或更新 Bot Account 时提交的安全草稿。 */
export interface MessengerAccountDraft {
  /** 更新时使用的 Bot Account ID；创建时可以省略。 */
  account_id?: string;
  /** 用户可见名称。 */
  name: string;
  /** 当前账号所属平台。 */
  provider: MessengerProvider;
  /** 当前账号是否启用。 */
  enabled: boolean;
  /** 新 Conversation 默认使用的 Agent ID；可省略。 */
  agent_id?: string;
  /** Telegram Bot Token；更新时留空表示保留。 */
  bot_token?: string;
  /** Feishu / QQ App ID。 */
  app_id?: string;
  /** Feishu / QQ App Secret；更新时留空表示保留。 */
  app_secret?: string;
  /** Feishu/Lark Open API 域名。 */
  domain?: string;
}
