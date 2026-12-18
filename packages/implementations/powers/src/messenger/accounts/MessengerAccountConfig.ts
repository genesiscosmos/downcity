/** Messenger Bot Account 配置校验、安全投影与 mutation。 */

import { generate_id } from "@downcity/agent";
import { validate_wechat_base_url } from "../channels/wechat/WechatApi.js";
import type { WechatAccountConfig } from "../types/MessengerAccount.js";
import type { PowerJsonObject, PowerJsonValue } from "@downcity/city/power";
import type {
  MessengerAccountConfig,
  MessengerAccountConnectionState,
  MessengerAccountDraft,
  MessengerAccountsConfig,
  MessengerAccountView,
  MessengerProvider,
} from "@/messenger/types/MessengerAccount.js";

/** 把 Power Config 解析成经过完整校验的 Account 配置。 */
export function read_messenger_accounts_config(value: PowerJsonObject): MessengerAccountsConfig {
  const accounts_value = value.accounts;
  if (accounts_value === undefined) return { accounts: [] };
  if (!Array.isArray(accounts_value)) throw new Error("Messenger accounts must be an array");
  const qq_apps = new Set<string>();
  const account_ids = new Set<string>();
  const accounts = accounts_value.map((item) => normalize_persisted_account(item));
  for (const account of accounts) {
    if (account_ids.has(account.account_id)) {
      throw new Error(`Messenger Account ID is duplicated: ${account.account_id}`);
    }
    if (account.provider === "qq") {
      if (qq_apps.has(account.app_id)) throw new Error("QQ Bot already exists");
      qq_apps.add(account.app_id);
    }
    account_ids.add(account.account_id);
  }
  return { accounts };
}

/** 创建一个经过校验的新 Account 配置。 */
export function create_messenger_account(
  config: MessengerAccountsConfig,
  draft_value: PowerJsonValue | undefined,
): { config: MessengerAccountsConfig; account: MessengerAccountConfig } {
  const draft = read_account_draft(draft_value);
  const account_id = normalize_text(draft.account_id) || `account_${generate_id()}`;
  if (config.accounts.some((account) => account.account_id === account_id)) {
    throw new Error(`Messenger Account already exists: ${account_id}`);
  }
  const account = normalize_account_draft({ ...draft, account_id });
  if (account.provider === "qq" && config.accounts.some(item => item.provider === "qq" && item.app_id === account.app_id)) {
    throw new Error("QQ Bot already exists");
  }
  return { config: { accounts: [...config.accounts, account] }, account };
}

/** 更新一个 Account，空密钥沿用当前值。 */
export function update_messenger_account(
  config: MessengerAccountsConfig,
  draft_value: PowerJsonValue | undefined,
): { config: MessengerAccountsConfig; account: MessengerAccountConfig } {
  const draft = read_account_draft(draft_value);
  const account_id = normalize_required(draft.account_id, "account_id");
  const current = config.accounts.find((account) => account.account_id === account_id);
  if (!current) throw new Error(`Messenger Account not found: ${account_id}`);
  if (current.provider !== draft.provider) {
    throw new Error("Messenger Account provider cannot be changed");
  }
  if (current.provider === "qq" && draft.app_id && draft.app_id !== current.app_id) {
    throw new Error("QQ Bot App ID cannot be changed");
  }
  const account = current.provider === "wechat" ? normalize_wechat_account({
    ...current, name: draft.name, enabled: draft.enabled, agent_id: draft.agent_id,
  }) : normalize_account_draft({
    ...draft,
    ...(draft.provider === "telegram" && !normalize_text(draft.bot_token)
      ? { bot_token: current.provider === "telegram" ? current.bot_token : "" }
      : {}),
    ...(current.provider === "qq" ? { app_id: current.app_id } : {}),
    ...("app_secret" in current && !normalize_text(draft.app_secret)
      ? { app_secret: current.app_secret }
      : {}),
  });
  return {
    config: {
      accounts: config.accounts.map((item) =>
        item.account_id === account_id ? account : item),
    },
    account,
  };
}

/** 删除一个 Account 配置。 */
export function delete_messenger_account(
  config: MessengerAccountsConfig,
  account_id_input: string,
): MessengerAccountsConfig {
  const account_id = normalize_required(account_id_input, "account_id");
  if (!config.accounts.some((account) => account.account_id === account_id)) {
    throw new Error(`Messenger Account not found: ${account_id}`);
  }
  return { accounts: config.accounts.filter((account) => account.account_id !== account_id) };
}

/** 把完整 Account 转成不会暴露密钥的 Desktop 视图。 */
export function to_messenger_account_view(
  account: MessengerAccountConfig,
  runtime?: { state: MessengerAccountConnectionState; last_error?: string },
): MessengerAccountView {
  return {
    account_id: account.account_id,
    name: account.name,
    provider: account.provider,
    enabled: account.enabled,
    ...(account.agent_id ? { agent_id: account.agent_id } : {}),
    credential_configured: "app_secret" in account
      ? Boolean(account.app_id && account.app_secret)
      : Boolean(account.bot_token),
    connection_state: account.enabled ? runtime?.state ?? "disconnected" : "disabled",
    ...(runtime?.last_error ? { last_error: runtime.last_error } : {}),
    ...("app_id" in account ? { app_id: account.app_id } : {}),
    ...(account.provider === "wechat" ? { bot_id: account.bot_id } : {}),
    ...(account.provider === "feishu" && account.domain ? { domain: account.domain } : {}),
  };
}

/** 把 Account 配置转成 Power Config JSON。 */
export function serialize_messenger_accounts_config(config: MessengerAccountsConfig): PowerJsonObject {
  return structuredClone(config) as unknown as PowerJsonObject;
}

/** 校验一条已经持久化的 Account。 */
function normalize_persisted_account(value: PowerJsonValue): MessengerAccountConfig {
  const source = as_object(value, "Messenger Account");
  if (source.provider === "wechat") return normalize_wechat_account(source);
  return normalize_account_draft({
    account_id: read_string(source, "account_id"),
    name: read_string(source, "name"),
    provider: read_provider(source.provider),
    enabled: source.enabled === true,
    agent_id: read_string(source, "agent_id"),
    bot_token: read_string(source, "bot_token"),
    app_id: read_string(source, "app_id"),
    app_secret: read_string(source, "app_secret"),
    domain: read_string(source, "domain"),
  });
}

/** 读取 Desktop Account 草稿。 */
function read_account_draft(value: PowerJsonValue | undefined): MessengerAccountDraft {
  const source = as_object(value, "Messenger Account draft");
  return {
    ...(read_string(source, "account_id") ? { account_id: read_string(source, "account_id") } : {}),
    name: read_string(source, "name"),
    provider: read_provider(source.provider),
    enabled: source.enabled === true,
    agent_id: read_string(source, "agent_id"),
    ...(read_string(source, "bot_token") ? { bot_token: read_string(source, "bot_token") } : {}),
    ...(read_string(source, "app_id") ? { app_id: read_string(source, "app_id") } : {}),
    ...(read_string(source, "app_secret") ? { app_secret: read_string(source, "app_secret") } : {}),
    ...(read_string(source, "domain") ? { domain: read_string(source, "domain") } : {}),
  };
}

/** 把草稿规范化为平台判别联合类型。 */
function normalize_account_draft(draft: MessengerAccountDraft & { account_id?: string }): MessengerAccountConfig {
  const common = {
    account_id: normalize_required(draft.account_id, "account_id"),
    name: normalize_required(draft.name, "name"),
    enabled: draft.enabled === true,
    ...(normalize_text(draft.agent_id) ? { agent_id: normalize_text(draft.agent_id) } : {}),
  };
  if (draft.provider === "telegram") {
    return {
      ...common,
      provider: "telegram",
      bot_token: normalize_required(draft.bot_token, "bot_token"),
    };
  }
  if (draft.provider === "qq") {
    const app_id = normalize_required(draft.app_id, "app_id");
    if (!/^\d+$/.test(app_id)) throw new Error("QQ App ID must be numeric");
    return { ...common, provider: "qq", app_id, app_secret: normalize_required(draft.app_secret, "app_secret") };
  }
  if (draft.provider === "feishu") {
    const domain = normalize_text(draft.domain);
    return {
      ...common,
      provider: "feishu",
      app_id: normalize_required(draft.app_id, "app_id"),
      app_secret: normalize_required(draft.app_secret, "app_secret"),
      ...(domain ? { domain } : {}),
    };
  }
  if (draft.provider === "wechat") throw new Error("微信账号必须通过宿主扫码登录创建");
  // 平台类型已在上面穷尽；保留显式失败，避免未来新增平台时静默走错分支。
  const unsupported_provider: never = draft.provider;
  throw new Error(`Unsupported Messenger provider: ${String(unsupported_provider)}`);
}

/** 规范化宿主持有的微信配置，不作为 Renderer 草稿入口。 */
export function normalize_wechat_account(source: PowerJsonObject | WechatAccountConfig): WechatAccountConfig {
  return {
    account_id: normalize_required(source.account_id, "account_id"),
    name: normalize_required(source.name, "name"),
    provider: "wechat", enabled: source.enabled === true,
    ...(normalize_text(source.agent_id) ? { agent_id: normalize_text(source.agent_id) } : {}),
    bot_token: normalize_required(source.bot_token, "bot_token"),
    bot_id: normalize_required(source.bot_id, "bot_id"),
    base_url: validate_wechat_base_url(normalize_required(source.base_url, "base_url")),
    ...(normalize_text(source.user_id) ? { user_id: normalize_text(source.user_id) } : {}),
  };
}

/** 要求 JSON 值是普通对象。 */
function as_object(value: PowerJsonValue | undefined, label: string): PowerJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

/** 读取支持的平台类型。 */
function read_provider(value: PowerJsonValue | undefined): MessengerProvider {
  const provider = normalize_text(value).toLowerCase();
  if (provider === "telegram" || provider === "feishu" || provider === "wechat" || provider === "qq") return provider;
  throw new Error(`Unsupported Messenger provider: ${provider || "empty"}`);
}

/** 读取一个 JSON 字符串字段。 */
function read_string(source: PowerJsonObject, key: string): string {
  return typeof source[key] === "string" ? String(source[key]).trim() : "";
}

/** 读取非空字符串。 */
function normalize_required(value: unknown, field: string): string {
  const normalized = normalize_text(value);
  if (!normalized) throw new Error(`Messenger Account field is required: ${field}`);
  return normalized;
}

/** 读取可选字符串。 */
function normalize_text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
