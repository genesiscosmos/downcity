/** 按连接读取的公开余额和每日用量，不包含上游原始响应。 */
/** 当前 Credits Card 的 Renderer 投影。 */
export interface TownCreditCardSummary {
  /** Card 类型。 */
  kind: "primary" | "ephemeral";
  /** Card 稳定标识。 */
  card_id: string;
  /** Card 用户可见名称。 */
  name: string;
  /** Card 当前余额。 */
  credits: number;
  /** 限时 Card 到期时间；永久 Card 为空。 */
  expires_at?: string;
  /** Card 当前状态。 */
  status: "active" | "depleted" | "expired";
}

/** 当前账户的 Credits 余额。 */
export interface TownCreditsSummary {
  /** 当前全部 Card 的可用 Credits。 */
  available_credits: number;
  /** 当前用户的 Credits Card。 */
  cards: TownCreditCardSummary[];
}

/** 当前账户某个自然日的用量。 */
export interface TownUsageDay {
  /** 用户所在时区的日期，格式 YYYY-MM-DD。 */
  date: string;
  /** 当日已入账 Credits 消费。 */
  credits_used: number;
  /** 当日 Token 总量。 */
  total_tokens: number;
  /** 当日 AI 执行次数。 */
  execution_count: number;
  /** 当日生成图片数量。 */
  image_count: number;
}

/** 当前账户用量与余额快照。 */
export interface TownAccountResources {
  /** 服务声明的美元换算率，缺省时不换算。 */
  credits_per_usd?: number;
  /** 额度协议单位，不跨服务直接相加。 */
  credits_unit?: string;
  /** 用量实际返回的时区。 */
  timezone?: string;
  /** 查询开始日期。 */
  from_date?: string;
  /** 查询结束日期。 */
  to_date?: string;
  /** 用量资源支持和读取状态。 */
  usage_status?: "available" | "unsupported" | "error";
  /** 额度资源支持和读取状态。 */
  credits_status?: "available" | "unsupported" | "error";
  /** 最近 365 个自然日的稀疏用量。 */
  usage_days: TownUsageDay[];
  /** 当前 Credits 余额；Downtown 未安装 CreditsService 时为空。 */
  credits?: TownCreditsSummary;
  /** 余额读取失败原因。 */
  credits_error?: string;
  /** 用量读取失败原因。 */
  usage_error?: string;
}
