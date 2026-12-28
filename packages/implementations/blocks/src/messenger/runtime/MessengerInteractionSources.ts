/**
 * Interaction 的精确外部来源追溯。
 * 直接入站由 Runtime 在 prompt 受理后绑定；后台续轮只沿 canonical input 的来源 Turn 继承。
 * 不取会话最新发送者、不从普通消息文本解析身份。无法完整定位时保留原宿主入口。
 */
import type { SessionMessage } from "@downcity/type";
import type { MessengerInteractionBridgeOptions } from "../types/MessengerInteractionBridge.js";
import { resolve_messenger_inbound_ids } from "./MessengerCompletion.js";

/** 仅读取已有 Session，不恢复执行器；完整分页后才提交来源，避免部分来源误判唯一用户。 */
export async function resolve_interaction_sources(
  options: MessengerInteractionBridgeOptions,
  agent_id: string,
  session_id: string,
  turn_id: string,
  session_type: string | undefined,
): Promise<string[] | null> {
  const stored = options.store.completion_routes.get(agent_id, session_id, turn_id);
  if (stored) return stored;
  const route = options.store.get_conversation_by_session(session_id);
  if (!route || route.agent_id !== agent_id || session_type !== 'chat') return null;
  const agent = await options.agents.get(agent_id);
  const session = await agent?.sessions.get(session_id, session_type);
  if (!session?.messages) return null;
  const messages: SessionMessage[] = [];
  let before_sequence: number | undefined;
  // 宿主消息页限制内收集；超预算保留宿主回答，不用不完整的来源授权外部回答者。
  for (let page_index = 0; page_index < 10; page_index += 1) {
    const page = await session.messages({
      before_sequence, limit: 100, max_bytes: 1024 * 1024,
    });
    messages.unshift(...page.messages.filter((message) => message.turn_id === turn_id && !message.origin));
    if (!page.next_before_sequence) {
      const ids = resolve_messenger_inbound_ids(options.store, agent_id, { session_id, turn_id, messages });
      if (!ids.length) return null;
      options.store.completion_routes.save(agent_id, session_id, turn_id, ids);
      return ids;
    }
    if (page.next_before_sequence === before_sequence) return null;
    before_sequence = page.next_before_sequence;
  }
  return null;
}
