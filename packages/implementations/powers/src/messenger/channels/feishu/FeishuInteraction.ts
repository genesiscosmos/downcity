/**
 * 飞书交互卡片展示与点击适配。
 * 卡片只携带 Runtime 的不透明回调值；操作身份取 WS 事件的 operator/context。
 * 卡片回调需及时响应，耗时处理继续由 Runtime 执行，终态通过消息更新同步。
 */
import type { PowerLogger } from "@downcity/city/power";
import type { MessengerConnectorContext } from "@/messenger/types/MessengerConnector.js";
import type { MessengerInteractionMessage } from "@/messenger/types/MessengerInteraction.js";
import type { FeishuSdkClient } from "./types/FeishuSdk.js";
import type { FeishuCardActionEvent, FeishuCardActionResponse, FeishuInteractionMessageResult } from "./types/FeishuInteraction.js";

/**
 * 当前飞书公开长连接路径不能承诺卡片回调可用，Runtime 必须在投影按钮前检查此值。
 * 本地 SDK 1.74.0 的 WSClient 忽略 type=card，且其公开文档声明不支持回调订阅。
 * 卡片创建、更新和 handler 均可独立保留；注册 handler 不改变传输层能力。
 */
export const FEISHU_CARD_CALLBACK_AVAILABLE = false;

/** 通过 SDK 创建或完整替换卡片；空按钮数组不产生 action 元素。 */
export async function send_feishu_interaction(
  client: FeishuSdkClient,
  input: MessengerInteractionMessage,
): Promise<string> {
  if (!input.text.trim()) throw new Error("Feishu interaction text cannot be empty");
  const elements: Record<string, unknown>[] = [
    { tag: "div", text: { tag: "plain_text", content: input.text } },
  ];
  for (const row of input.buttons) {
    if (row.length === 0) continue;
    elements.push({ tag: "action", actions: row.map((button) => {
      if (!button.label.trim() || !button.value) throw new Error("Feishu interaction requires a button label and value");
      return {
        tag: "button", text: { tag: "plain_text", content: button.label },
        value: { value: button.value }, type: "default",
      };
    }) });
  }
  const content = JSON.stringify({ config: { wide_screen_mode: true, update_multi: true }, elements });
  if (input.message_id) {
    const result = await client.im.v1.message.patch({
      path: { message_id: input.message_id }, data: { content },
    });
    assert_message_result(result);
    return input.message_id;
  }
  const reply_id = input.reply_to_message_id || input.thread_id;
  const result = reply_id
    ? await client.im.v1.message.reply({
      path: { message_id: reply_id },
      data: { msg_type: "interactive", content, ...(input.thread_id ? { reply_in_thread: true } : {}) },
    })
    : await client.im.v1.message.create({
      params: { receive_id_type: "chat_id" },
      data: { receive_id: input.chat_id, msg_type: "interactive", content },
    });
  assert_message_result(result);
  const message_id = result.data?.message_id;
  if (!message_id) throw new Error("Feishu interaction response is missing message_id");
  return message_id;
}

/** 业务错误也必须抛出，不能将 SDK resolve 当成平台成功。 */
function assert_message_result(result: FeishuInteractionMessageResult): void {
  if (result?.code !== 0) throw new Error(`Feishu interaction failed: ${result?.code ?? "unknown"} ${result?.msg || ""}`);
}

/** 在飞书规定的回调时间内返回提示；超时后的 Runtime 操作不会被重复提交。 */
export async function handle_feishu_card_action(
  client: FeishuSdkClient,
  event: FeishuCardActionEvent,
  receive_interaction: MessengerConnectorContext["receive_interaction"],
  logger: PowerLogger,
  known_chat_type?: string,
): Promise<FeishuCardActionResponse> {
  const chat_id = event?.context?.open_chat_id;
  const message_id = event?.context?.open_message_id;
  const user_id = event?.operator?.open_id;
  const value = event?.action?.value?.value;
  if (typeof chat_id !== "string" || !chat_id || typeof message_id !== "string" || !message_id ||
    typeof user_id !== "string" || !user_id || typeof value !== "string" || !value) {
    return { toast: { type: "error", content: "此操作无效或已过期" } };
  }
  const operation = (async (): Promise<FeishuCardActionResponse> => {
    // chat_type 表示群可见性；chat_mode 才能区分 p2p/group/topic，必须查询真实聊天。
    let chat_mode = known_chat_type;
    if (!["p2p", "group", "topic"].includes(chat_mode || "")) {
      const chat = await client.im.v1.chat.get({ path: { chat_id } });
      if (chat.code === 0) chat_mode = chat.data?.chat_mode;
    }
    if (!["p2p", "group", "topic"].includes(chat_mode || "")) {
      throw new Error("Feishu interaction chat identity could not be verified");
    }
    const result = await receive_interaction({
      chat_id, message_id, user_id, value,
      chat_type: chat_mode === "p2p" ? "p2p" : "group",
    });
    return { toast: {
      type: "info",
      content: result.text || (result.handled ? "已收到" : "此操作无效或已过期"),
    } };
  })().catch((error): FeishuCardActionResponse => {
    logger.warn("飞书交互回调失败", { error: String(error) });
    return { toast: { type: "error", content: "处理失败，请稍后重试" } };
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<FeishuCardActionResponse>((resolve) => {
        timeout = setTimeout(() => resolve({ toast: { type: "info", content: "处理中，请查看消息更新" } }), 2500);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
