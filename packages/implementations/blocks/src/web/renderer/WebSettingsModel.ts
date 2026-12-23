/** Web 设置模型：整页共享编辑基线，一次校验所有修改，每个凭据只提交一次。 */
import type { WebConfigPatch, WebConfigView, WebCredentialTarget } from "../types/WebBlockConfig.js";
import type { WebProviderCapability } from "../types/WebPage.js";
import { DEFAULT_PROVIDER, PROVIDER_FIELD, PROVIDER_OPTIONS, web_capabilities } from "./WebSettingsOptions.js";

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

/** 遍历唯一的凭据草稿，搜索与网页读取共享的字段只会出现一次。 */
export function pending_web_secrets(draft: WebSettingsDraft): WebSecretKey[] {
  return (Object.keys(draft.secrets) as WebSecretKey[]).filter((key) => draft.secrets[key].value || draft.secrets[key].clear);
}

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

/** 浏览器普通字段可以直接比较，数值输入则要保留未完成的编辑。 */
const browser_fields = ["cdp_url", "browser_executable_path", "default_url", "kernel_headless", "kernel_captcha_solver", "kernel_proxy_mode"] as const;

/** 关闭时只持久化 disabled，保留草稿内的服务商选择，方便重新开启。 */
function selected_provider(value: WebCapabilityDraft) {
  return value.enabled ? value.provider : "disabled";
}

/** 离开和保存共用同一判断，尚未通过校验的输入也受保护。 */
export function web_draft_dirty(draft: WebSettingsDraft, baseline: WebConfigView): boolean {
  return web_capabilities.some(({ key }) => selected_provider(draft.capabilities[key]) !== baseline[PROVIDER_FIELD[key]])
    || pending_web_secrets(draft).length > 0
    || browser_fields.some((key) => draft[key] !== baseline[key])
    || draft.timeout_ms !== String(baseline.timeout_ms)
    || draft.max_observation_chars !== String(baseline.max_observation_chars);
}

/** 限制通用参数的整数范围，空输入不能隐式转换为零。 */
function numeric(value: string, minimum: number, maximum: number, label: string) {
  const parsed = Number(value);
  if (!value.trim() || !Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label}需为 ${minimum} 到 ${maximum} 的整数`);
  return parsed;
}

/** 只提交相对编辑基线变化的字段，避免覆盖其他地方更新的配置。 */
export function web_settings_patch(draft: WebSettingsDraft, baseline: WebConfigView): WebConfigPatch {
  const patch: WebConfigPatch = {};
  for (const { key, label } of web_capabilities) {
    const value = draft.capabilities[key];
    const option = PROVIDER_OPTIONS[key].find(item => item.value === value.provider);
    if (!option) throw new Error("请选择有效服务商");
    // 移除共享凭据前逐组检查，避免保存一个已启用但无法选择的服务商。
    const removing = option.credential ? draft.secrets[option.credential].clear
      : option.value === "cdp" && baseline.cdp_url.trim() && !draft.cdp_url.trim();
    if (value.enabled && removing) throw new Error(`请先为“${label}”选择其他服务商或关闭该能力，再移除 ${option.label} 配置。`);
    const provider = selected_provider(value);
    const field = PROVIDER_FIELD[key];
    if (provider !== baseline[field]) Object.assign(patch, { [field]: provider });
  }
  for (const key of pending_web_secrets(draft)) {
    const secret = draft.secrets[key];
    if (secret.clear) patch[`clear_${key}`] = true;
    else patch[key] = secret.value;
  }
  if (draft.kernel_proxy_mode === "default" && !draft.kernel_captcha_solver) throw new Error("Kernel 默认代理需要开启自动验证码");
  for (const key of browser_fields) {
    if (draft[key] !== baseline[key]) Object.assign(patch, { [key]: draft[key] });
  }
  const timeout = numeric(draft.timeout_ms, 1000, 60000, "操作超时");
  const maximum = numeric(draft.max_observation_chars, 1, 100000, "观察字符上限");
  if (timeout !== baseline.timeout_ms) patch.timeout_ms = timeout;
  if (maximum !== baseline.max_observation_chars) patch.max_observation_chars = maximum;
  return patch;
}
