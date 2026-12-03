/** Web 分类表单模型：各页保存自己的字段，共享凭据同步草稿，切换分类不丢输入。 */
import type { WebConfigPatch, WebConfigView, WebCredentialTarget } from "../types/WebPowerConfig.js";
import type { WebProviderCapability } from "../types/WebPage.js";
import { DEFAULT_PROVIDER, PROVIDER_FIELD, PROVIDER_OPTIONS, type WebSettingsCategory } from "./WebSettingsOptions.js";

/** 共享凭据的有限标识，CDP 地址属于普通连接字段。 */
export type WebSecretKey = Exclude<WebCredentialTarget, "cdp_url">;

/** 单项能力的临时选择；关闭期间保留本轮选项以便重新打开。 */
export interface WebCapabilityDraft {
  /** 本轮草稿是否启用能力，保存前不影响运行态。 */ enabled: boolean;
  /** 启用时使用的 Provider，必须来自该能力的有效选项。 */ provider: string;
}

/** 凭据只在当前页面内存中短暂保存。 */
export interface WebSecretDraft {
  /** 用户输入的新值；留空表示保留已保存值。 */ value: string;
  /** 用户明确要求保存时清除原值。 */ clear: boolean;
}

/** 页面的一份完整草稿，数值使用字符串以保留空值和非法输入。 */
export interface WebSettingsDraft {
  /** 三项能力的开关及 Provider 选择。 */ capabilities: Record<WebProviderCapability, WebCapabilityDraft>;
  /** 服务商独立凭据；DeepSeek 与 Context.dev 分别被搜索与网页读取共同引用。 */ secrets: Record<WebSecretKey, WebSecretDraft>;
  /** Kernel 新会话是否使用无头镜像。 */ kernel_headless: boolean;
  /** Kernel 是否自动处理验证码。 */ kernel_captcha_solver: boolean;
  /** Kernel 网页网络出口。 */ kernel_proxy_mode: "direct" | "default";
  /** Remote CDP 的连接地址。 */ cdp_url: string;
  /** 本地 Chrome 路径，留空自动发现。 */ browser_executable_path: string;
  /** 新建浏览器会话的默认 URL。 */ default_url: string;
  /** 操作超时的原始数字输入，单位毫秒。 */ timeout_ms: string;
  /** 页面观察字符上限的原始数字输入。 */ max_observation_chars: string;
}

/** 凭据顺序与已保存状态字段的唯一映射。 */
export const web_credentials = [
  { key: "tavily_api_key", label: "Tavily API Key", configured: "tavily_api_key_configured" },
  { key: "exa_api_key", label: "Exa API Key", configured: "exa_api_key_configured" },
  { key: "deepseek_api_key", label: "DeepSeek API Key", configured: "deepseek_api_key_configured" },
  { key: "firecrawl_api_key", label: "Firecrawl API Key", configured: "firecrawl_api_key_configured" },
  { key: "context_dev_api_key", label: "Context.dev API Key", configured: "context_dev_api_key_configured" },
  { key: "kernel_api_key", label: "Kernel API Key", configured: "kernel_api_key_configured" },
] as const;

/** 读取快照只填普通字段，所有密码输入从空值开始。 */
export function create_web_draft(config: WebConfigView): WebSettingsDraft {
  const capability = (key: WebProviderCapability): WebCapabilityDraft => ({ enabled: config[PROVIDER_FIELD[key]] !== "disabled",
    provider: config[PROVIDER_FIELD[key]] === "disabled" ? DEFAULT_PROVIDER[key] : config[PROVIDER_FIELD[key]] });
  return {
    capabilities: { search: capability("search"), document: capability("document"), browser: capability("browser") },
    secrets: { tavily_api_key: { value: "", clear: false }, exa_api_key: { value: "", clear: false }, deepseek_api_key: { value: "", clear: false }, firecrawl_api_key: { value: "", clear: false }, context_dev_api_key: { value: "", clear: false }, kernel_api_key: { value: "", clear: false } },
    kernel_headless: config.kernel_headless, kernel_captcha_solver: config.kernel_captcha_solver, kernel_proxy_mode: config.kernel_proxy_mode,
    cdp_url: config.cdp_url, browser_executable_path: config.browser_executable_path, default_url: config.default_url,
    timeout_ms: String(config.timeout_ms), max_observation_chars: String(config.max_observation_chars),
  };
}

/** 每类所有凭据集中出现，DeepSeek 与 Context.dev 分别在两个页面引用同一草稿和保存值。 */
export function web_capability_credentials(category: WebSettingsCategory): readonly WebSecretKey[] {
  return category === "search" ? ["tavily_api_key", "exa_api_key", "deepseek_api_key", "context_dev_api_key"]
    : category === "document" ? ["firecrawl_api_key", "deepseek_api_key", "context_dev_api_key"] : category === "browser" ? ["kernel_api_key"] : [];
}

/** 当前分类拥有的普通输入字段；Provider 与秘密输入单独处理。 */
function category_fields(category: WebSettingsCategory) {
  return category === "browser" ? ["cdp_url", "browser_executable_path", "default_url", "kernel_headless", "kernel_captcha_solver", "kernel_proxy_mode"] as const
    : category === "general" ? ["timeout_ms", "max_observation_chars"] as const : [];
}

/** 草稿比较不做验证，非法或空输入仍算修改；省略分类时检查整个工作区。 */
export function web_draft_dirty(draft: WebSettingsDraft, baseline: WebConfigView, category?: WebSettingsCategory): boolean {
  if (!category) return (["search", "document", "browser", "general"] as const).some((key) => web_draft_dirty(draft, baseline, key));
  const original = create_web_draft(baseline);
  const value = category !== "general" ? draft.capabilities[category] : undefined;
  return !!value && category !== "general" && (value.enabled !== original.capabilities[category].enabled || (value.enabled && value.provider !== original.capabilities[category].provider))
    || web_capability_credentials(category).some((key) => !!draft.secrets[key].value || draft.secrets[key].clear)
    || category_fields(category).some((key) => draft[key] !== original[key]);
}

/** 只校验和提交当前分类；其他分类的非法输入或草稿不影响本页保存。 */
export function web_settings_patch(draft: WebSettingsDraft, baseline: WebConfigView, category: WebSettingsCategory): WebConfigPatch {
  const patch: WebConfigPatch = {};
  if (category !== "general") {
    const value = draft.capabilities[category];
    if (!PROVIDER_OPTIONS[category].some((option) => option.value === value.provider)) throw new Error("请选择有效服务商");
    const provider = value.enabled ? value.provider : "disabled";
    if (provider !== baseline[PROVIDER_FIELD[category]]) Object.assign(patch, { [PROVIDER_FIELD[category]]: provider });
  }
  for (const key of web_capability_credentials(category)) {
    const secret = draft.secrets[key];
    if (secret.clear) Object.assign(patch, { [`clear_${key}`]: true });
    else if (secret.value) Object.assign(patch, { [key]: secret.value });
  }
  if (category === "browser") {
    if (draft.kernel_proxy_mode === "default" && !draft.kernel_captcha_solver) throw new Error("Kernel 默认代理需要开启自动验证码");
    for (const key of category_fields(category)) {
      if (draft[key] !== baseline[key]) Object.assign(patch, { [key]: draft[key] });
    }
  }
  if (category === "general") {
    const numeric = (value: string, minimum: number, maximum: number, label: string) => {
      const parsed = Number(value);
      if (!value.trim() || !Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label}需为 ${minimum} 到 ${maximum} 的整数`);
      return parsed;
    };
    const timeout = numeric(draft.timeout_ms, 1000, 60000, "操作超时");
    const maximum = numeric(draft.max_observation_chars, 1, 100000, "观察字符上限");
    if (timeout !== baseline.timeout_ms) patch.timeout_ms = timeout;
    if (maximum !== baseline.max_observation_chars) patch.max_observation_chars = maximum;
  }
  return patch;
}

/** 保存回执只清除本页字段；其他分类保留原草稿与基线，空闲字段吸收最新配置。 */
export function reconcile_web_draft(draft: WebSettingsDraft, baseline: WebConfigView, saved: WebConfigView, category: WebSettingsCategory) {
  const next = create_web_draft(saved);
  const next_baseline = { ...saved };
  const original = create_web_draft(baseline);
  for (const key of ["search", "document", "browser"] as const) {
    if (key === category) continue;
    const value = draft.capabilities[key];
    if (value.enabled !== original.capabilities[key].enabled || (value.enabled && value.provider !== original.capabilities[key].provider)) {
      next.capabilities[key] = value;
      Object.assign(next_baseline, { [PROVIDER_FIELD[key]]: baseline[PROVIDER_FIELD[key]] });
    }
  }
  for (const { key, configured } of web_credentials) {
    if (web_capability_credentials(category).includes(key)) continue;
    if (draft.secrets[key].value || draft.secrets[key].clear) { next.secrets[key] = draft.secrets[key]; next_baseline[configured] = baseline[configured]; }
  }
  for (const group of ["browser", "general"] as const) {
    if (group === category) continue;
    for (const key of category_fields(group)) if (draft[key] !== original[key]) {
      Object.assign(next, { [key]: draft[key] });
      Object.assign(next_baseline, { [key]: baseline[key] });
    }
  }
  return { draft: next, baseline: next_baseline };
}
