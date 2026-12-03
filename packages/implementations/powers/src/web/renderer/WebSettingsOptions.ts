/** Web 设置按分类导航，每类集中展示所有 Provider；当前选择不影响可编辑参数的可见性。 */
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

/** 一项分类对应一个 Mainview 页面，服务商不形成子页。 */
export type WebSettingsCategory = WebProviderCapability | "general";

/** 分类导航只保存有限类别，不携带草稿和凭据。 */
export const web_categories: readonly { /** 分类稳定键。 */ key: WebSettingsCategory; /** 分类名称。 */ label: string }[] = [
  ...web_capabilities, { key: "general", label: "通用" },
];

/** 空路由默认搜索，未知分类同样回到搜索页。 */
export function read_web_category(value: unknown): WebSettingsCategory {
  return web_categories.find((item) => item.key === value)?.key ?? "search";
}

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

/** 控制台入口仅传受控凭据标识，不允许展示组件选择任意 URL。 */
export function web_console_input(target: WebCredentialTarget) { return { target }; }
