/**
 * Telegram 交互消息适配。
 * 只转换平台展示协议；按钮值由 Runtime 生成，平台不解释交互业务或审批权限。
 * 单条交互始终对应一个消息 ID，不拆分正文，也不在结果未知时重发创建请求。
 */
import type { MessengerInteractionMessage, MessengerInteractionInput } from "@/messenger/types/MessengerInteraction.js";
import type { TelegramApiClient } from "./ApiClient.js";
import type { TelegramUpdate } from "./Shared.js";

/** 创建或替换问题消息，空按钮数组会显式清除旧键盘。 */
export async function send_telegram_interaction(
  api: TelegramApiClient,
  input: MessengerInteractionMessage,
): Promise<string> {
  if (!input.text.trim() || [...input.text].length > 4096) {
    throw new Error("Telegram interaction text must contain 1–4096 characters");
  }
  const inline_keyboard = input.buttons.map((row) => row.map((button) => {
    if (!button.label.trim() || Buffer.byteLength(button.value, "utf8") < 1 ||
      Buffer.byteLength(button.value, "utf8") > 64) {
      throw new Error("Telegram interaction buttons require a label and 1–64 bytes of callback data");
    }
    return { text: button.label, callback_data: button.value };
  })).filter((row) => row.length > 0);
  const message_id = input.message_id ? parse_positive_id(input.message_id) : undefined;
  const payload = {
    chat_id: input.chat_id,
    text: input.text,
    reply_markup: { inline_keyboard },
  };
  if (message_id) {
    try {
      await api.requestJson("editMessageText", { ...payload, message_id });
    } catch (error) {
      // Telegram 对内容完全相同的幂等更新返回 400；此时现有消息就是目标状态。
      if (!(error instanceof Error) || !error.message.includes("message is not modified")) throw error;
    }
    return String(message_id);
  }
  const result = await api.requestJson<NonNullable<TelegramUpdate["message"]>>("sendMessage", {
    ...payload,
    ...(input.thread_id ? { message_thread_id: parse_positive_id(input.thread_id) } : {}),
    ...(input.reply_to_message_id ? {
      reply_parameters: { message_id: parse_positive_id(input.reply_to_message_id) },
    } : {}),
  });
  if (!result?.message_id) throw new Error("Telegram interaction response is missing message_id");
  return String(result.message_id);
}

/** 从平台事件提取文本回答；群聊仅允许明确回复本 Bot 的问题消息。 */
export function extract_telegram_interaction_reply(
  message: TelegramUpdate["message"],
  bot_id: number | undefined,
): MessengerInteractionInput | undefined {
  if (!message?.text?.trim() || !message.reply_to_message?.message_id ||
    !message.from?.id || message.from.is_bot || !bot_id ||
    message.reply_to_message.from?.id !== bot_id) return undefined;
  return {
    chat_id: String(message.chat.id),
    message_id: String(message.reply_to_message.message_id),
    user_id: String(message.from.id),
    chat_type: message.chat.type,
    thread_id: message.message_thread_id ? String(message.message_thread_id) : undefined,
    text: message.text,
    event_id: `message:${message.message_id}`,
  };
}

/** 校验 Bot API 要求的正整数消息和话题 ID。 */
function parse_positive_id(value: string): number {
  const parsed_id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed_id) || parsed_id <= 0) {
    throw new Error("Telegram interaction requires a positive integer message/thread ID");
  }
  return parsed_id;
}
