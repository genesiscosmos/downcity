/** 微信扫码管理的宿主入口；只接受会话 ID 与安全草稿，凭据从宿主内存直接保存。 */
import type { PowerJsonObject, PowerJsonValue, PowerLifecycleContext } from "@downcity/city/power";
import { normalize_wechat_account, read_messenger_accounts_config, serialize_messenger_accounts_config, to_messenger_account_view } from "../accounts/MessengerAccountConfig.js";
import type { MessengerAccountMutations } from "./MessengerAccountMutations.js";
import type { WechatLoginService } from "../accounts/WechatLogin.js";
import type { MessengerRuntime } from "../runtime/MessengerRuntime.js";

/** 注册 UI 专用动作，这些入口不会作为 Agent Power Actions 暴露。 */
export function register_wechat_login_host_actions(
  context: PowerLifecycleContext,
  resolve_runtime: () => MessengerRuntime,
  login: WechatLoginService,
  account_mutations: MessengerAccountMutations,
): void {
  context.power.action({ id: "wechat.login.begin", run: async (input) => {
    const source = object_input(input ?? {});
    const account_id = string_input(source, "account_id", false);
    const account = account_id ? read_messenger_accounts_config(context.config.get()).accounts.find((entry) => entry.account_id === account_id) : undefined;
    if (account_id && account?.provider !== "wechat") throw new Error("微信账号不存在");
    return await login.begin(account?.provider === "wechat" ? account : undefined) as unknown as PowerJsonValue;
  } });
  context.power.action({ id: "wechat.login.status", run: async (input) =>
    login.read(string_input(object_input(input), "login_id")) as unknown as PowerJsonValue });
  context.power.action({ id: "wechat.login.verify", run: async (input) => {
    const source = object_input(input);
    return login.verify(string_input(source, "login_id"), string_input(source, "code")) as unknown as PowerJsonValue;
  } });
  context.power.action({ id: "wechat.login.cancel", run: async (input) => {
    login.cancel(string_input(object_input(input), "login_id"));
    return { cancelled: true };
  } });
  context.power.action({ id: "wechat.login.commit", run: async (input) => {
    const source = object_input(input);
    return await login.commit(string_input(source, "login_id"), (entry) => account_mutations.run(async () => {
      context.abort_signal.throwIfAborted();
      const current = read_messenger_accounts_config(context.config.get());
      const existing = current.accounts.find((account) => account.account_id === entry.account_id);
      if (entry.expected_bot_id && (existing?.provider !== "wechat" || existing.bot_id !== entry.expected_bot_id)) {
        throw new Error("原微信账号已删除或发生变化，请重新扫码");
      }
      if (current.accounts.some((account) => account.provider === "wechat" && account.bot_id === entry.credentials.bot_id && account.account_id !== entry.account_id)) {
        throw new Error("该微信 Bot 已存在，请在原账号中重新登录");
      }
      const draft = existing ?? object_input(source.draft);
      if (!existing && draft.provider !== "wechat") throw new Error("微信账号草稿平台无效");
      const account = normalize_wechat_account({
        account_id: entry.account_id, name: string_input(draft as unknown as PowerJsonObject, "name"),
        enabled: draft.enabled === true,
        ...(typeof draft.agent_id === "string" ? { agent_id: draft.agent_id } : {}),
        ...entry.credentials, provider: "wechat",
      });
      await context.config.set(serialize_messenger_accounts_config({ accounts: [
        ...current.accounts.filter((item) => item.account_id !== account.account_id), account,
      ] }));
      // 配置已持久化，重试提交仍使用同一个 account_id，不会重复建号。
      context.abort_signal.throwIfAborted();
      await resolve_runtime().restart_account(account);
      return to_messenger_account_view(account, resolve_runtime().get_account_state(account.account_id));
    })) as unknown as PowerJsonValue;
  } });
}

/** 宿主动作输入必须是普通 JSON 对象。 */
function object_input(input: PowerJsonValue | undefined): PowerJsonObject {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("微信登录参数无效");
  return input;
}

/** 读取稳定 ID 或可展示的安全字段，不接受隐式对象转换。 */
function string_input(input: PowerJsonObject, key: string, required = true): string {
  const value = typeof input[key] === "string" ? String(input[key]).trim() : "";
  if (required && !value) throw new Error(`微信登录缺少 ${key}`);
  return value;
}
