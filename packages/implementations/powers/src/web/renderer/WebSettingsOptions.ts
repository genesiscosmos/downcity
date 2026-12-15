/** Web 单页设置的能力顺序与服务商选项。各组独立选择，共享凭据按字段名关联。 */
import type { WebProviderCapability } from "../types/WebPage.js";
import type { WebCredentialTarget } from "../types/WebPowerConfig.js";

/** Provider 选项只表达真实服务商，关闭状态由能力开关负责。 */
interface WebProviderOption {
  /** 持久配置使用的稳定枚举。 */ value: string;
  /** 用户可见名称。 */ label: string;
  /** 该服务商的密码配置项；无 Key 的服务商省略。 */ credential?: Exclude<WebCredentialTarget, "cdp_url">;
}

/** 能力分组的固定顺序。 */
export const web_capabilities: readonly { /** 能力稳定键。 */ key: WebProviderCapability; /** 设置组名称。 */ label: string }[] = [
  { key: "search", label: "搜索" }, { key: "document", label: "网页读取" }, { key: "browser", label: "浏览器" },
];

/** 各能力自己的 Provider 字段。 */
export const PROVIDER_FIELD = { search: "search_provider", document: "document_provider", browser: "browser_provider" } as const;

/** 关闭能力重新打开且没有本轮选择时，使用对应缺省值。 */
export const DEFAULT_PROVIDER = { search: "auto", document: "fetch", browser: "local" };

/** 当前可配置的真实 Provider。 */
export const PROVIDER_OPTIONS: Record<WebProviderCapability, readonly WebProviderOption[]> = {
  search: [{ value: "auto", label: "自动选择" }, { value: "tavily", label: "Tavily", credential: "tavily_api_key" }, { value: "exa", label: "Exa", credential: "exa_api_key" }, { value: "deepseek", label: "DeepSeek", credential: "deepseek_api_key" }, { value: "context_dev", label: "Context.dev", credential: "context_dev_api_key" }],
  document: [{ value: "fetch", label: "Fetch" }, { value: "firecrawl", label: "Firecrawl", credential: "firecrawl_api_key" }, { value: "deepseek", label: "DeepSeek", credential: "deepseek_api_key" }, { value: "context_dev", label: "Context.dev", credential: "context_dev_api_key" }],
  browser: [{ value: "local", label: "Local Chrome" }, { value: "cdp", label: "Remote CDP" }, { value: "kernel", label: "Kernel", credential: "kernel_api_key" }],
};
