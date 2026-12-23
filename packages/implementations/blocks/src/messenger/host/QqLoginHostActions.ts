/** QQ 扫码的 Desktop 专用动作。平台凭据从扫码服务直接进入宿主账号写入队列。 */
import type { BlockJsonObject, BlockJsonValue, BlockLifecycleContext } from "@downcity/city/block";
import {
  create_messenger_account,
  read_messenger_accounts_config,
  serialize_messenger_accounts_config,
  to_messenger_account_view,
  update_messenger_account,
} from "../accounts/MessengerAccountConfig.js";
import type { QqLoginService } from "../accounts/QqLogin.js";
import type { MessengerRuntime } from "../runtime/MessengerRuntime.js";
import type { MessengerAccountMutations } from "./MessengerAccountMutations.js";

/** 注册会话动作；重新绑定的目标身份只取自当前配置。 */
export function register_qq_login_host_actions(
  context: BlockLifecycleContext,
  resolve_runtime: () => MessengerRuntime,
  login: QqLoginService,
  account_mutations: MessengerAccountMutations,
): void {
  context.block.action({ id: "qq.login.begin", run: async (input) => {
    context.abort_signal.throwIfAborted();
    const { account_id } = object_input(input ?? {});
    if (account_id === undefined) return { ...login.begin() };
    const account = read_messenger_accounts_config(context.config.get()).accounts.find(item => item.account_id === account_id);
    if (account?.provider !== "qq") throw new Error("QQ Bot not found");
    return { ...login.begin(account) };
  } });
  context.block.action({ id: "qq.login.status", run: async (input) => ({ ...login.read(login_id(input)) }) });
  context.block.action({ id: "qq.login.cancel", run: async (input) => {
    login.cancel(login_id(input));
    return { cancelled: true };
  } });
  context.block.action({ id: "qq.login.commit", run: async (input) => {
    const source = object_input(input);
    const saved = await login.commit(login_id(source), (entry) => account_mutations.run(async () => {
      context.abort_signal.throwIfAborted();
      const current = read_messenger_accounts_config(context.config.get());
      const existing = current.accounts.find(account => account.account_id === entry.account_id);
      if (entry.expected_app_id && (existing?.provider !== "qq" || existing.app_id !== entry.expected_app_id)) {
        throw new Error("QQ Bot changed or removed");
      }
      // 更新只替换原账号凭据；新建只采纳名称、开关和默认路由，忽略界面传入的身份字段。
      const draft = entry.expected_app_id ? existing : object_input(source.draft);
      if (draft?.provider !== "qq") throw new Error("Invalid QQ Bot draft");
      const account_input = {
        account_id: entry.account_id, provider: "qq", name: draft.name, enabled: draft.enabled === true,
        ...(typeof draft.agent_id === "string" ? { agent_id: draft.agent_id } : {}),
        ...entry.credentials,
      };
      const mutate = entry.expected_app_id ? update_messenger_account : create_messenger_account;
      const { account, config } = mutate(current, account_input);
      await context.config.set(serialize_messenger_accounts_config(config));
      context.abort_signal.throwIfAborted();
      const runtime = resolve_runtime();
      try {
        await runtime.restart_account(account);
      } catch {
        // 配置已保存，不再重复创建账号，也不将连接器异常原文带回界面。
        return to_messenger_account_view(account, { state: "error", last_error: "QQ Bot restart failed" });
      }
      return to_messenger_account_view(account, runtime.get_account_state(account.account_id));
    }));
    return { ...saved };
  } });
}

/** 输入必须是结构化的 UI 动作参数。 */
function object_input(value: BlockJsonValue | undefined): BlockJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid QQ login input");
  return value;
}

/** 查询、取消、提交共用同一个非空扫码标识。 */
function login_id(input: BlockJsonValue | undefined): string {
  const value = object_input(input).login_id;
  if (typeof value !== "string" || !value.trim()) throw new Error("Missing QQ login ID");
  return value.trim();
}
