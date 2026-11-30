/**
 * FeishuInbound：飞书入站字段归一化辅助。
 *
 * 关键点（中文）
 * - 只做发送者身份提取、mention 清理等纯逻辑。
 * - 不依赖 Feishu SDK client，也不承担授权/入队/回复职责。
 */

import type { MessengerInteractionInput } from "@/messenger/types/MessengerInteraction.js";
import type { FeishuMessageEvent, FeishuSenderIdentity } from "@/messenger/channels/feishu/types/FeishuChannel.js";

/**
 * 抽取发送者主身份。
 */
export function extractFeishuSenderIdentity(
  data: FeishuMessageEvent,
): FeishuSenderIdentity {
  const openId = String(data?.sender?.sender_id?.open_id || "").trim();
  if (openId) {
    return { senderId: openId, idType: "open_id" };
  }

  const user_id = String(data?.sender?.sender_id?.user_id || "").trim();
  if (user_id) {
    return { senderId: user_id, idType: "user_id" };
  }

  const unionId = String(data?.sender?.sender_id?.union_id || "").trim();
  if (unionId) {
    return { senderId: unionId, idType: "union_id" };
  }

  return {};
}

/**
 * 清理飞书 `<at>` 提及标签。
 */
export function stripFeishuAtMentions(text: string): string {
  if (!text) return text;
  return text
    .replace(/<at\b[^>]*>[^<]*<\/at>/gi, " ")
    .replace(/\\s+/g, " ")
    .trim();
}

/**
 * 判断是否为群聊。
 */
export function isFeishuGroupChat(chatType: string): boolean {
  return chatType !== "p2p";
}

/**
 * 提取明确回复某条问题消息的文本，消息归属由 Runtime 的真实消息绑定验证。
 * MessageHandler 应在 Access 通过后、普通指令入队前调用；handled=false 时保留原有 mention 规则。
 */
export function extract_feishu_interaction_reply(
  data: FeishuMessageEvent,
): MessengerInteractionInput | undefined {
  const message = data?.message;
  const user_id = extractFeishuSenderIdentity(data).senderId;
  if (!message?.parent_id || !message.chat_id || !user_id || message.message_type !== "text") return undefined;
  let content: unknown;
  try {
    content = JSON.parse(message.content);
  } catch {
    return undefined;
  }
  if (!content || typeof content !== "object" || !("text" in content) || typeof content.text !== "string" || !content.text.trim()) return undefined;
  return {
    chat_id: message.chat_id,
    message_id: message.parent_id,
    user_id,
    chat_type: message.chat_type,
    text: stripFeishuAtMentions(content.text),
    event_id: `message:${message.message_id}`,
  };
}
