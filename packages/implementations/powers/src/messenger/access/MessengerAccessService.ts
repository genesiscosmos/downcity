/** 每个账号只有一份聊天策略。连接器核实身份，宿主完成配对；交互复核不创建配对码。 */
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
    return this.with_store(store => this.account_detail(store, account));
  }

  /** 只有账号详情需要读出全部群关联，消息入口只查询当前群。 */
  private account_detail(store: MessengerAccessStore, account: MessengerAccessAccount): MessengerAccessSnapshot {
    const policy = store.snapshot(account);
    if (account.provider === "qq" && policy.owner_id) {
      policy.owner_groups = store.owner_groups(account.account_id, policy.owner_id);
    }
    return policy;
  }

  /** 群内指令只创建引用，必须经 Desktop 才能绑定或解除。 */
  update_group(account: MessengerAccessAccount, change: { /** Bot 对本人群消息返回的短期引用。 */ reference: string }
    | { /** 要撤销本人关联的群地址。 */ chat_id: string }): MessengerAccessSnapshot {
    return this.with_store(store => store.transaction(() => {
      const policy = store.snapshot(account);
      if (account.provider !== "qq" || !policy.owner_id) throw new Error("请先在 QQ 私聊绑定本人");
      if ("reference" in change) {
        if (!policy.allow_groups) throw new Error("请先开启群聊");
        store.link_group(account.account_id, policy.owner_id, change.reference);
      } else {
        store.unlink_group(account.account_id, change.chat_id);
      }
      return this.account_detail(store, account);
    }));
  }

  /** 只接收可编辑的策略字段，不能通过表单直接指定本人。 */
  configure(account: MessengerAccessAccount, policy: MessengerAccessPolicy): MessengerAccessSnapshot {
    const { mode, allow_groups, user_ids } = policy;
    if (!["owner", "selected", "everyone"].includes(mode) || typeof allow_groups !== "boolean"
      || !Array.isArray(user_ids) || user_ids.some(id => typeof id !== "string" || !id.trim())) {
      throw new Error("Invalid Messenger access policy");
    }
    return this.with_store(store => store.transaction(() => {
      const { owner_id } = store.snapshot(account);
      const next = { owner_id, mode, allow_groups: account.provider !== "wechat" && allow_groups,
        user_ids: [...new Set(user_ids.map(id => id.trim()))].filter(id => id !== owner_id) };
      store.save(account, next);
      return this.account_detail(store, account);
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
      return this.account_detail(store, account);
    }));
  }

  remove(account: MessengerAccessAccount): void {
    this.with_store(store => store.transaction(() => store.remove(account)));
  }

  /** 投递和提交前只读复核。 */
  check(input: MessengerAccessIdentityInput, account: MessengerAccessAccount): MessengerAccessDecision {
    return this.decide(input, account, false, false);
  }

  /** 配对消息只在原私聊处理，不会进入模型。 */
  evaluate(input: MessengerAccessIdentityInput, account: MessengerAccessAccount, pairing = false): MessengerAccessDecision {
    return this.decide(input, account, true, pairing);
  }

  private decide(input: MessengerAccessIdentityInput, account: MessengerAccessAccount, incoming: boolean, pairing: boolean): MessengerAccessDecision {
    const scope = resolve_messenger_access_scope(input.channel, input.chat_type);
    const subject_id = normalize_text(input.subject_id);
    const missing: MessengerAccessDecision = { allowed: false, principal_id: "", scope, reason: "identity_missing" };
    if (!normalize_text(input.chat_id) || !subject_id || !normalize_text(input.issuer) || !normalize_text(input.chat_type)
      || input.channel !== account.provider || input.issuer !== account.account_id) return missing;
    return this.with_store(store => store.transaction((): MessengerAccessDecision => {
      const principal = incoming ? store.upsert_principal(input) : store.get_principal_by_identity(input);
      if (!principal) return missing;
      const policy = store.snapshot(account);
      const qq_group = account.provider === "qq" && scope === "group";
      // 群身份只对消息来源群生效；绝不把昵称、群主角色或引用作者当成本人。
      const linked_member = qq_group && policy.owner_id ? store.group_owner(input.issuer, policy.owner_id, input.chat_id) : undefined;
      const is_owner = (linked_member ?? policy.owner_id) === subject_id;
      const result = { principal_id: principal.principal_id, scope, subject_id, is_owner, allowed: false };
      if (scope === "group" && !policy.allow_groups) return { ...result, reason: "groups_disabled" };
      if (incoming && pairing && qq_group && policy.owner_id && !linked_member && !is_owner) {
        const group_reference = store.group_reference(input.issuer, policy.owner_id, {
          chat_id: input.chat_id, member_id: subject_id, display_name: input.display_name,
        });
        return { ...result, reason: "pairing", group_reference };
      }
      const allowed = is_owner || policy.mode === "everyone" || (policy.mode === "selected" && policy.user_ids.includes(subject_id));
      if (incoming && scope === "direct" && !policy.owner_id && (pairing || !allowed)) {
        return { ...result, reason: "pairing", pairing_code: store.pairing_code(account, subject_id) };
      }
      // 已配对或来自群聊的命令也由连接器消费，避免作为普通指令转入 Agent。
      if (incoming && pairing) return { ...result, reason: "pairing" };
      return { ...result, allowed, reason: allowed ? "allowed" : "restricted" };
    }));
  }
}
