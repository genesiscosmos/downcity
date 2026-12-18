/**
 * Interaction 投影的接收位置解析。来源问答沿精确 Turn 追溯；管理投递只读取 City 当前授权。
 * 本模块不改变原 Session，也不从普通聊天文本、显示名或最近会话推断审批身份。
 */
import { randomBytes } from "node:crypto";
import type { SessionDescriptor } from "@downcity/type";
import type { PowerInteractionManagementGrant } from "@downcity/city/power";
import type { MessengerAgentInteraction } from "@/messenger/types/MessengerInteraction.js";
import type { MessengerInteractionBinding } from "@/messenger/types/MessengerInteractionBinding.js";
import type { MessengerInteractionBridgeOptions } from "@/messenger/types/MessengerInteractionBridge.js";
import { resolve_interaction_sources } from "./MessengerInteractionSources.js";
import { public_questions } from "./MessengerInteractionView.js";
import { FEISHU_CARD_CALLBACK_AVAILABLE } from "@/messenger/channels/feishu/FeishuInteraction.js";

/** 完整原始引用比较，不能只比较 interaction_id。 */
export function same_interaction(item: MessengerAgentInteraction, binding: MessengerInteractionBinding): boolean {
  return item.reference.session_type === binding.reference.session_type && item.reference.session_id === binding.reference.session_id
    && item.reference.turn_id === binding.reference.turn_id && item.reference.interaction_id === binding.reference.interaction_id;
}

/** 管理绑定必须仍指向相同授权版本与已验证私聊。 */
export function management_grant(binding: MessengerInteractionBinding, grants: PowerInteractionManagementGrant[]): PowerInteractionManagementGrant | undefined {
  return grants.find((grant) => grant.grant_id === binding.grant_id && grant.principal_id === binding.principal_id
    && grant.issuer === binding.account_id && grant.subject_id === binding.user_id && grant.chat_id === binding.chat_id
    && grant.channel === "telegram" && grant.chat_type === "private" && !binding.thread_id && grant.agent_ids.includes(binding.agent_id));
}

/** 当前来源仍属于原始唯一发送者；群准入和会话最新发送者均不足以代答。 */
export function source_valid(options: MessengerInteractionBridgeOptions, binding: MessengerInteractionBinding): boolean {
  if (!binding.conversation_id || !binding.source_agent_id || !binding.source_session_id || !binding.source_turn_id) return false;
  const route = options.store.get_conversation(binding.conversation_id);
  const sources = options.store.completion_routes.get(binding.source_agent_id, binding.source_session_id, binding.source_turn_id);
  return Boolean(route?.status === "active" && route.agent_id === binding.source_agent_id && route.session_id === binding.source_session_id
    && sources?.length && sources.every((id) => {
      const inbound = options.store.get_inbound(id);
      return Boolean(inbound && inbound.conversation_id === binding.conversation_id && inbound.message.sender_id === binding.user_id);
    }));
}

/** 补齐当前原请求的授权投影，投递和 /inbox 共用这些持久绑定。 */
export async function interaction_bindings(options: MessengerInteractionBridgeOptions, agent_id: string, item: MessengerAgentInteraction): Promise<MessengerInteractionBinding[]> {
  const existing = options.store.interactions.list().filter((binding) => binding.agent_id === agent_id && same_interaction(item, binding));
  if (item.interaction.status !== "pending" || !item.can_respond) return existing;
  const { grants } = await options.context.system.interaction_management_snapshot();
  for (const grant of grants.filter((entry) => entry.agent_ids.includes(agent_id))) {
    const account = options.accounts().find((entry) => entry.account_id === grant.issuer && entry.provider === "telegram" && entry.enabled);
    if (!account || existing.some((binding) => binding.mode === "management" && binding.grant_id === grant.grant_id)) continue;
    const source_binding = existing.find((binding) => binding.mode !== "management" && binding.state !== "closed"
      && binding.account_id === grant.issuer && binding.user_id === grant.subject_id && binding.chat_id === grant.chat_id && !binding.thread_id);
    if (source_binding) {
      source_binding.mode = "management"; source_binding.principal_id = grant.principal_id; source_binding.grant_id = grant.grant_id;
      options.store.interactions.save(source_binding);
      continue;
    }
    const binding: MessengerInteractionBinding = {
      ...base_binding(agent_id, item), mode: "management", principal_id: grant.principal_id, grant_id: grant.grant_id,
      account_id: account.account_id, user_id: grant.subject_id, chat_id: grant.chat_id, chat_type: "private", inbound_ids: [],
    };
    options.store.interactions.save(binding);
    existing.push(binding);
  }
  if (existing.some((binding) => binding.mode !== "management")) return existing;
  const parent = (item as MessengerAgentInteraction & Partial<SessionDescriptor>).parent;
  const source_agent = parent?.agent_id || agent_id;
  const source_session = parent?.session_id || item.reference.session_id;
  const source_turn = parent?.turn_id || (!parent ? item.reference.turn_id : undefined);
  if (!source_turn) return existing;
  const inbound_ids = await resolve_interaction_sources(options, source_agent, source_session, source_turn,
    parent ? (item as MessengerAgentInteraction & Partial<SessionDescriptor>).parent_session_type : item.reference.session_type);
  if (!inbound_ids?.length) return existing;
  const sources = inbound_ids.map((id) => options.store.get_inbound(id));
  const first = sources[0];
  if (!first?.conversation_id || !first.message.sender_id || sources.some((entry) => !entry || entry.conversation_id !== first.conversation_id
    || entry.message.sender_id !== first.message.sender_id)) return existing;
  const route = options.store.get_conversation(first.conversation_id);
  const account = options.accounts().find((entry) => entry.account_id === first.account_id && entry.enabled);
  if (!route || route.agent_id !== source_agent || route.session_id !== source_session || route.status !== "active" || !account) return existing;
  if (existing.some((binding) => binding.account_id === route.account_id && binding.user_id === first.message.sender_id
    && binding.chat_id === route.external_chat_id && binding.thread_id === route.thread_id && binding.state !== "closed")) return existing;
  if (account.provider === "qq") return existing;
  const questions = public_questions(item);
  if (account.provider === "feishu" && !FEISHU_CARD_CALLBACK_AVAILABLE && questions?.some((question) => question.type !== "text")) return existing;
  const binding: MessengerInteractionBinding = {
    ...base_binding(agent_id, item), mode: "source", source_agent_id: source_agent, source_session_id: source_session, source_turn_id: source_turn,
    account_id: route.account_id, conversation_id: route.conversation_id, inbound_ids, user_id: first.message.sender_id,
    chat_id: route.external_chat_id, chat_type: route.chat_type, thread_id: route.thread_id, reply_to_message_id: first.message.external_message_id,
  };
  options.store.interactions.save(binding);
  existing.push(binding);
  return existing;
}

/** 只构造投影草稿，不复制 canonical pending 状态。 */
function base_binding(agent_id: string, item: MessengerAgentInteraction) {
  return {
    binding_id: randomBytes(12).toString("hex"), agent_id, reference: item.reference,
    message_ids: [] as string[], question_index: 0, answers: [], selected: [] as string[], processed_events: [] as string[],
    state: "host" as MessengerInteractionBinding["state"], delivery_state: "ready" as MessengerInteractionBinding["delivery_state"],
  };
}
