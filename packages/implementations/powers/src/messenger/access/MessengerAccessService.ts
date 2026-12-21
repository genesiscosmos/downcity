/** 每个账号只有一份聊天策略。连接器核实身份，宿主完成配对；交互复核不创建配对码。 */
import { is_model_reference } from "@downcity/type";
import { can_message, is_messenger_access_mode } from "@/messenger/types/MessengerAccess.js";
import path from "node:path";
import { MessengerAccessStore } from "./MessengerAccessStore.js";
import type {
  MessengerAccessAccount, MessengerAccessDecision, MessengerAccessIdentityInput,
  MessengerAccessPolicy, MessengerAccessScope, MessengerAccessServiceOptions, MessengerAccessSnapshot,
} from "@/messenger/types/MessengerAccess.js";
import type { MessengerDispatchChannel } from "@/messenger/types/MessengerDispatcher.js";

const CHANNELS: MessengerDispatchChannel[] = ["telegram", "feishu", "wechat", "qq"];

function normalize_text(value: unknown): string {
  return String(value || "").trim();
}

/** 判断是否为 Messenger Access 支持渠道。 */
export function is_messenger_access_channel(value: unknown): value is MessengerDispatchChannel {
  return CHANNELS.includes(normalize_text(value).toLowerCase() as MessengerDispatchChannel);
}

/** 根据平台会话类型解析准入范围。 */
export function resolve_messenger_access_scope(
  channel: MessengerDispatchChannel,
  chat_type?: string,
): MessengerAccessScope {
  const type = normalize_text(chat_type).toLowerCase();
  if (!type) return "group";
  if (channel === "telegram" || channel === "qq") return type === "private" ? "direct" : "group";
  if (channel === "wechat") return type === "private" || type === "direct" ? "direct" : "group";
  return type === "p2p" ? "direct" : "group";
}

/**
 * 当前 Messenger Power 的 Bot Account Access 应用服务。
 */
export class MessengerAccessService {
  private readonly data_path: string;
  constructor(options: MessengerAccessServiceOptions) {
    this.data_path = path.resolve(normalize_text(options.data_path) || ".");
  }

  private with_store<T>(operation: (store: MessengerAccessStore) => T): T {
    const store = new MessengerAccessStore(this.data_path);
    try {
      return operation(store);
    } finally {
      store.close();
    }
  }

  snapshot(account: MessengerAccessAccount): MessengerAccessSnapshot {
    return this.with_store(store => store.snapshot(account));
  }

  /** 只接收可编辑的策略字段，不能通过表单直接指定本人。 */
  configure(account: MessengerAccessAccount, policy: MessengerAccessPolicy): MessengerAccessSnapshot {
    const { direct_mode, group_mode, user_ids, group_decision } = policy;
    if (group_decision && (account.provider !== "qq" || group_mode === "disabled" || !is_model_reference(group_decision.model)
      || typeof group_decision.binding_id !== "string" || !group_decision.binding_id.trim())) {
      throw new Error("Invalid group decision model");
    }
    if (!is_messenger_access_mode(direct_mode) || (group_mode !== "disabled" && !is_messenger_access_mode(group_mode))
      || !Array.isArray(user_ids) || user_ids.some(id => typeof id !== "string" || !id.trim())) {
      throw new Error("Invalid Messenger access policy");
    }
    return this.with_store(store => store.transaction(() => {
      const { owner_id } = store.snapshot(account);
      const next: MessengerAccessSnapshot = { owner_id, direct_mode, ...(group_decision ? { group_decision } : {}), group_mode: account.provider === "wechat" ? "disabled" : group_mode,
        user_ids: [...new Set(user_ids.map(id => id.trim()))].filter(id => id !== owner_id) };
      store.save(account, next);
      return store.snapshot(account);
    }));
  }

  /** 配对与读取最新策略在同一事务完成，不允许重复绑定。 */
  pair(account: MessengerAccessAccount, code: string): MessengerAccessSnapshot {
    return this.with_store(store => store.transaction(() => {
      const current = store.snapshot(account);
      if (current.owner_id) throw new Error("账号已绑定本人");
      const owner_id = store.consume_code(account, code);
      const next = { ...current, owner_id, user_ids: current.user_ids.filter(id => id !== owner_id) };
      store.save(account, next);
      return store.snapshot(account);
    }));
  }

  remove(account: MessengerAccessAccount): void {
    this.with_store(store => store.transaction(() => store.remove(account)));
  }

  /** 投递和提交前只读复核。 */
  check(input: MessengerAccessIdentityInput, account: MessengerAccessAccount): MessengerAccessDecision {
    return this.decide(input, account, false, false);
  }

  /** 配对仅限私聊；群内的配对指令也由连接器处理，不交给 Agent。 */
  evaluate(input: MessengerAccessIdentityInput, account: MessengerAccessAccount, pairing = false): MessengerAccessDecision {
    return this.decide(input, account, true, pairing);
  }

  private decide(input: MessengerAccessIdentityInput, account: MessengerAccessAccount, incoming: boolean, pairing: boolean): MessengerAccessDecision {
    const scope = resolve_messenger_access_scope(input.channel, input.chat_type);
    const subject_id = normalize_text(input.subject_id);
    const missing: MessengerAccessDecision = { allowed: false, principal_id: "", scope, reason: "identity_missing" };
    if (!normalize_text(input.chat_id) || !subject_id || !normalize_text(input.issuer) || !normalize_text(input.chat_type)
      || input.channel !== account.provider || input.issuer !== account.account_id) return missing;
    // 群聊可能比私聊更开放，未识别的会话类型不能套用群聊权限。
    if (scope === "group" && input.chat_type !== "group"
      && !(input.channel === "telegram" && input.chat_type === "supergroup")) return missing;
    return this.with_store(store => store.transaction((): MessengerAccessDecision => {
      const principal = incoming ? store.upsert_principal(input) : store.get_principal_by_identity(input);
      if (!principal) return missing;
      const policy = store.snapshot(account);
      const is_owner = policy.owner_id === subject_id;
      const result = { principal_id: principal.principal_id, scope, subject_id, is_owner, allowed: false };
      const mode = scope === "direct" ? policy.direct_mode : policy.group_mode;
      if (mode === "disabled") return { ...result, reason: "groups_disabled" };
      const allowed = can_message(policy, scope, subject_id);
      if (incoming && scope === "direct" && !policy.owner_id && (pairing || !allowed)) {
        return { ...result, reason: "pairing", pairing_code: store.pairing_code(account, subject_id) };
      }
      // 已配对或来自群聊的命令也由连接器消费，避免作为普通指令转入 Agent。
      if (incoming && pairing) return { ...result, reason: "pairing" };
      return { ...result, allowed, reason: allowed ? "allowed" : "restricted" };
    }));
  }
}
