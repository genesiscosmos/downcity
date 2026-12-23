/** Messenger Desktop Bot Account、Conversation 与 Runtime 管理 Actions。 */

import { is_messenger_access_mode, type GroupDecisionOption } from "@/messenger/types/MessengerAccess.js";
import type {
  BlockJsonObject,
  BlockJsonValue,
  BlockLifecycleContext,
} from "@downcity/city/block";
import {
  create_messenger_account,
  delete_messenger_account,
  read_messenger_accounts_config,
  serialize_messenger_accounts_config,
  to_messenger_account_view,
  update_messenger_account,
} from "@/messenger/accounts/MessengerAccountConfig.js";
import { is_model_reference, same_model, SESSION_KIND_CHANNEL, SESSION_TYPE_CHAT } from "@downcity/type";
import type { MessengerRuntime } from "@/messenger/runtime/MessengerRuntime.js";
import type {
  MessengerAccountDetailSnapshot,
  MessengerDesktopSnapshot,
} from "@/messenger/types/MessengerDesktop.js";
import { MessengerAccessService } from "@/messenger/access/MessengerAccessService.js";
import type { MessengerAccountMutations } from "./MessengerAccountMutations.js";
import type { FeishuAppRegistrationService } from "@/messenger/accounts/FeishuAppRegistration.js";

/** 注册 Messenger Block 的 Desktop 业务 Actions。 */
export function register_messenger_account_host_actions(
  context: BlockLifecycleContext,
  resolve_runtime: () => MessengerRuntime,
  feishu_registration: FeishuAppRegistrationService,
  account_mutations: MessengerAccountMutations,
): void {
  context.block.action({
    id: "accounts.snapshot",
    run: async () => as_json(await create_snapshot(context, resolve_runtime())),
  });
  const access = new MessengerAccessService({ data_path: context.storage.path });
  const access_account = (source: BlockJsonObject) => {
    const account_id = read_required_string(source, "account_id");
    const account = read_messenger_accounts_config(context.config.get()).accounts.find(item => item.account_id === account_id);
    if (!account) throw new Error("Messenger Account not found");
    return account;
  };
  context.block.action({
    id: "access.pair",
    run: async input => account_mutations.run(async () => {
      const source = read_object(input);
      const account = access_account(source);
      const next = access.pair(account, read_required_string(source, "code"));
      if (account.provider === "qq") resolve_runtime().sync_group_access(account.account_id, next);
      return as_json(next);
    }),
  });
  // 只在操作智能参与设置时查目录，账号详情的定时刷新不产生模型查询。
  const decision_models = async (): Promise<GroupDecisionOption[]> => {
    if (!context.town) return [];
    const { items } = await context.town.models.list({ modality: "decision", signal: AbortSignal.timeout(5000) });
    return items.filter(item => item.modalities.includes("decision") && item.source_kind === "downtown")
      .map(({ model, binding_id, source_name }) => ({ model, binding_id, label: `${model.id} · ${source_name}` }));
  };
  context.block.action({ id: "groups.decision_models", run: async () => as_json(await decision_models()) });
  context.block.action({
    id: "access.configure",
    run: async input => account_mutations.run(async () => {
      const source = read_object(input);
      const { direct_mode, group_mode, user_ids } = source;
      if (!is_messenger_access_mode(direct_mode) || (group_mode !== "disabled" && !is_messenger_access_mode(group_mode))
        || !Array.isArray(user_ids) || !user_ids.every((id): id is string => typeof id === "string")) {
        throw new Error("Invalid Messenger access policy");
      }
      const account = access_account(source);
      let group_decision = access.snapshot(account).group_decision;
      if (group_mode === "disabled" || source.group_decision === null) group_decision = undefined;
      else if (source.group_decision !== undefined) {
        const { model, binding_id } = read_object(source.group_decision);
        if (account.provider !== "qq" || !is_model_reference(model)) throw new Error("Invalid group decision model");
        const selected = (await decision_models()).find(entry => same_model(entry.model, model) && entry.binding_id === binding_id);
        if (!selected) throw new Error("Decision model unavailable");
        group_decision = { model: selected.model, binding_id: selected.binding_id };
      }
      const next = access.configure(account, { direct_mode, group_mode, user_ids, group_decision });
      if (account.provider === "qq") resolve_runtime().sync_group_access(account.account_id, next);
      return as_json(next);
    }),
  });
  context.block.action({
    id: "accounts.detail",
    run: async (input) => as_json(await create_detail(
      context,
      resolve_runtime(),
      read_required_id(input, "account_id"),
    )),
  });
  context.block.action({
    id: "qq.group.proactive_allowed",
    run: async input => {
      const source = read_object(input);
      return resolve_runtime().qq_group_proactive_allowed(
        read_required_string(source, "account_id"), read_required_string(source, "conversation_id"),
      );
    },
  });
  context.block.action({
    id: "accounts.create",
    run: async (input) => account_mutations.run(async () => {
      const current = read_messenger_accounts_config(context.config.get());
      const mutation = create_messenger_account(current, input);
      await context.config.set(serialize_messenger_accounts_config(mutation.config));
      await resolve_runtime().restart_account(mutation.account);
      return as_json(to_messenger_account_view(
        mutation.account,
        resolve_runtime().get_account_state(mutation.account.account_id),
      ));
    }),
  });
  context.block.action({
    id: "accounts.update",
    run: async (input) => account_mutations.run(async () => {
      const current = read_messenger_accounts_config(context.config.get());
      const mutation = update_messenger_account(current, input);
      await context.config.set(serialize_messenger_accounts_config(mutation.config));
      await resolve_runtime().restart_account(mutation.account);
      return as_json(to_messenger_account_view(
        mutation.account,
        resolve_runtime().get_account_state(mutation.account.account_id),
      ));
    }),
  });
  context.block.action({
    id: "accounts.delete",
    run: async (input) => account_mutations.run(async () => {
      const account_id = read_required_id(input, "account_id");
      const current = read_messenger_accounts_config(context.config.get());
      const next = delete_messenger_account(current, account_id);
      await resolve_runtime().stop_account(account_id);
      await context.config.set(serialize_messenger_accounts_config(next));
      const account = current.accounts.find(item => item.account_id === account_id);
      if (account) access.remove(account);
      if (read_boolean(input, "delete_data")) {
        resolve_runtime().store.delete_account_data(account_id);
      }
      return { account_id, deleted: true };
    }),
  });
  context.block.action({
    id: "accounts.restart",
    run: async (input) => {
      const account_id = read_required_id(input, "account_id");
      const config = read_messenger_accounts_config(context.config.get());
      const account = config.accounts.find((item) => item.account_id === account_id);
      if (!account) throw new Error(`Messenger Account not found: ${account_id}`);
      await resolve_runtime().restart_account(account);
      return as_json(to_messenger_account_view(
        account,
        resolve_runtime().get_account_state(account_id),
      ));
    },
  });
  context.block.action({
    id: "accounts.test",
    run: async (input) => as_json(
      await resolve_runtime().test_account(read_required_id(input, "account_id")),
    ),
  });
  context.block.action({
    id: "accounts.refresh_network",
    run: async () => {
      // 关键点（中文）：网络代理变化后必须用新出口重建连接，否则旧连接会继续用旧代理。
      await resolve_runtime().restart_enabled_accounts();
      const snapshot = await create_snapshot(context, resolve_runtime());
      return as_json(snapshot.accounts);
    },
  });
  context.block.action({
    id: "feishu.register.begin",
    run: async () => as_json(await feishu_registration.begin()),
  });
  context.block.action({
    id: "feishu.register.status",
    run: async (input) => as_json(
      feishu_registration.read(read_required_id(input, "registration_id")),
    ),
  });
  context.block.action({
    id: "feishu.register.cancel",
    run: async (input) => {
      feishu_registration.cancel(read_required_id(input, "registration_id"));
      return as_json({ cancelled: true });
    },
  });
  context.block.action({
    id: "conversations.update_route",
    run: async (input) => {
      const source = read_object(input);
      const conversation_id = read_required_string(source, "conversation_id");
      const current = resolve_runtime().store.get_conversation(conversation_id);
      if (!current) throw new Error(`Messenger conversation not found: ${conversation_id}`);
      const agent_id = read_required_string(source, "agent_id");
      const route_changed = agent_id !== current.agent_id;
      const account = read_messenger_accounts_config(context.config.get()).accounts.find(
        (item) => item.account_id === current.account_id,
      );
      if (!account) throw new Error(`Messenger Account not found: ${current.account_id}`);
      return await resolve_runtime().agent_resources.with_agent(agent_id, async () => {
      const next_session = route_changed
        ? await context.system.create_agent_session({
            agent_id,
            type: SESSION_TYPE_CHAT, kind: SESSION_KIND_CHANNEL,
          })
        : undefined;
      return as_json(resolve_runtime().update_conversation({
        conversation_id,
        agent_id,
        ...(next_session ? { session_id: next_session.session_id } : {}),
      }));
      });
    },
  });
  context.block.action({
    id: "conversations.reset_session",
    run: async (input) => {
      const conversation_id = read_required_id(input, "conversation_id");
      const current = resolve_runtime().store.get_conversation(conversation_id);
      if (!current) throw new Error(`Messenger conversation not found: ${conversation_id}`);
      const account = read_messenger_accounts_config(context.config.get()).accounts.find(
        (item) => item.account_id === current.account_id,
      );
      if (!account) throw new Error(`Messenger Account not found: ${current.account_id}`);
      return await resolve_runtime().agent_resources.with_agent(current.agent_id, async () => {
      const session = await context.system.create_agent_session({
        agent_id: current.agent_id,
        type: SESSION_TYPE_CHAT, kind: SESSION_KIND_CHANNEL,
      });
      return as_json(resolve_runtime().update_conversation({
        conversation_id,
        session_id: session.session_id,
      }));
      });
    },
  });
  context.block.action({
    id: "conversations.set_status",
    run: async (input) => {
      const source = read_object(input);
      const status = source.status === "active" || source.status === "paused"
        ? source.status
        : undefined;
      if (!status) throw new Error("Messenger Conversation status must be active or paused");
      return as_json(resolve_runtime().update_conversation({
        conversation_id: read_required_string(source, "conversation_id"),
        status,
      }));
    },
  });
  context.block.action({
    id: "reliability.retry",
    run: async (input) => {
      const source = read_object(input);
      const direction = source.direction === "inbox" || source.direction === "outbox"
        ? source.direction
        : undefined;
      if (!direction) throw new Error("Messenger reliability direction must be inbox or outbox");
      const item_id = read_required_string(source, "item_id");
      const account_id = read_required_string(source, "account_id");
      const item_account_id = direction === "inbox"
        ? resolve_runtime().store.get_inbound(item_id)?.account_id
        : resolve_runtime().store.get_outbound(item_id)?.account_id;
      if (item_account_id !== account_id) {
        throw new Error("Messenger reliability item does not belong to this Bot Account");
      }
      const retried = direction === "inbox"
        ? resolve_runtime().store.retry_inbound(item_id)
        : resolve_runtime().store.retry_outbound(item_id);
      if (retried) {
        if (direction === "inbox") void resolve_runtime().process_pending_inbox();
        else void resolve_runtime().process_pending_outbox();
      }
      return { account_id, direction, item_id, retried };
    },
  });
}

/** 创建 资源列表和详情 共享的 Account 列表快照。 */
async function create_snapshot(
  context: BlockLifecycleContext,
  runtime: MessengerRuntime,
): Promise<MessengerDesktopSnapshot> {
  const config = read_messenger_accounts_config(context.config.get());
  return {
    accounts: config.accounts.map((account) =>
      to_messenger_account_view(account, runtime.get_account_state(account.account_id))),
    agents: await context.system.list_agents(),
  };
}

/** 创建一个 Account 的详情快照。 */
async function create_detail(
  context: BlockLifecycleContext,
  runtime: MessengerRuntime,
  account_id: string,
): Promise<MessengerAccountDetailSnapshot> {
  const config = read_messenger_accounts_config(context.config.get());
  const account = config.accounts.find((item) => item.account_id === account_id);
  if (!account) throw new Error(`Messenger Account not found: ${account_id}`);
  const management = await context.system.interaction_management_snapshot();
  const access = new MessengerAccessService({ data_path: context.storage.path }).snapshot(account);
  return {
    interaction_management: {
      recipients: management.recipients.filter(entry => entry.issuer === account_id && entry.subject_id === access.owner_id),
      grants: management.grants.filter((entry) => entry.issuer === account_id),
    },
    account: to_messenger_account_view(account, runtime.get_account_state(account_id)),
    conversations: runtime.store.list_conversations(account_id),
    activity: runtime.store.list_activity(account_id),
    access,
    reliability_failures: [
      ...runtime.store.list_failed_inbound(account_id).map((item) => ({
        direction: "inbox" as const,
        item_id: item.inbound_id,
        ...(item.conversation_id ? { conversation_id: item.conversation_id } : {}),
        attempt_count: item.attempt_count,
        error: item.error || "Inbox processing failed",
        updated_at: item.updated_at,
      })),
      ...runtime.store.list_failed_outbound(account_id).map((item) => ({
        direction: "outbox" as const,
        item_id: item.delivery_id,
        conversation_id: item.conversation_id,
        attempt_count: item.attempt_count,
        error: item.error || "Outbox delivery failed",
        updated_at: item.updated_at,
      })),
    ].sort((left, right) => right.updated_at - left.updated_at),
  };
}

/** 把结构化 View 转为 Block JSON。 */
function as_json(value: unknown): BlockJsonValue {
  return value as BlockJsonValue;
}

/** 读取 JSON Object。 */
function read_object(input: BlockJsonValue | undefined): BlockJsonObject {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Messenger action input must be an object");
  }
  return input;
}

/** 读取一个必填 ID。 */
function read_required_id(input: BlockJsonValue | undefined, key: string): string {
  return read_required_string(read_object(input), key);
}

/** 读取一个必填字符串。 */
function read_required_string(source: BlockJsonObject, key: string): string {
  const value = typeof source[key] === "string" ? String(source[key]).trim() : "";
  if (!value) throw new Error(`Messenger action field is required: ${key}`);
  return value;
}

/** 读取布尔字段。 */
function read_boolean(input: BlockJsonValue | undefined, key: string): boolean {
  return read_object(input)[key] === true;
}
