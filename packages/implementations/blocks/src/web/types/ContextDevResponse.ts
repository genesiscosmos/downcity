/** Context.dev REST 响应的最小读取协议；第三方字段保持原名，Provider 在使用前验证实际值。 */

/** 已通过对象与 URL 校验的单个搜索候选页面。 */
export interface ContextDevSearchItem {
  /** 已验证为非空字符串的页面 URL。 */
  url: string;
  /** 页面标题；缺失或类型不符时返回 null。 */
  title?: unknown;
  /** 搜索摘要；缺失或类型不符时返回 null。 */
  description?: unknown;
}

/** Search 的最小响应视图。 */
export interface ContextDevSearchResponse {
  /** 按相关性排序的候选列表；必须验证为数组后使用。 */
  results?: unknown;
}

/** Scrape 的最小响应视图。 */
export interface ContextDevScrapeResponse {
  /** 抓取后的最终 URL；缺失时使用请求 URL。 */
  url?: unknown;
  /** Markdown 输出独立于 HTTP 状态报告成功或失败。 */
  markdown?: {
    /** 仅 true 表示本次 Markdown 输出成功。 */
    success?: unknown;
    /** Markdown 正文；只接受字符串。 */
    data?: unknown;
  } | null;
  /** 页面 metadata，未提取到的字段可能缺失。 */
  metadata?: {
    /** 页面标题；缺失或类型不符时返回 null。 */
    title?: unknown;
  } | null;
}
