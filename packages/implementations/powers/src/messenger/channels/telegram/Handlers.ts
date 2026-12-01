import type { TelegramPlatformClient } from "./TelegramPlatformClient.js";
import type { MessengerConnectorContext } from "@/messenger/types/MessengerConnector.js";
import type { PowerLogger } from "@downcity/city/power";
import type { TelegramUpdate, TelegramUser } from "./Shared.js";

/**
 * Telegram command/callback handlers。
 *
 * 关键点（中文）
 * - handler 通过参数接收 logger，不依赖全局 runtime
 * - 方便在不同运行环境复用（server / test）
 */

/**
 * Telegram 指令处理上下文。
 *
 * 说明（中文）
 * - 采用显式注入，避免 handler 反向依赖 server / core 单例
 */
export type TelegramHandlerContext = {
  logger: PowerLogger;
  sendMessage: (
    chatId: string,
    text: string,
    opts?: { messageThreadId?: number },
  ) => Promise<void>;
  clearChat: (chatId: string, messageThreadId?: number) => Promise<void>;
  /** Connector 验证事件后直接交给 Runtime 的待处理入口。 */
  interaction_inbox: MessengerConnectorContext["interaction_inbox"];
};

/**
 * 处理 Telegram 斜杠命令。
 *
 * 说明（中文）
 * - 当前只处理少量内置命令，其他消息走常规会话链路
 */
export async function handleTelegramCommand(
  ctx: TelegramHandlerContext,
  params: {
    chatId: string;
    command: string;
    /** 认证事件的原聊天类型。 */
    chat_type?: string;
    from?: TelegramUser;
    messageThreadId?: number;
  },
): Promise<void> {
  const username = params.from?.username || "Unknown";
  ctx.logger.info(`Received command: ${params.command} (${username})`);

  const [commandToken] = params.command.trim().split(/\s+/);
  const cmd = (commandToken || "").split("@")[0]?.toLowerCase();

  switch (cmd) {
    case "/start":
    case "/help":
      await ctx.sendMessage(
        params.chatId,
        `🤖 Downcity Bot

Available commands:
- /inbox - View pending interactions in an authorized private chat
- /status - View agent status
- /clear - Delete conversation completely
- <any message> - Execute instruction`,
      );
      break;

    case "/inbox": {
      const page_text = params.command.trim().split(/\s+/)[1] ?? "1";
      const page = Number(page_text);
      if (!/^\d+$/.test(page_text) || !Number.isSafeInteger(page) || page < 1) {
        await ctx.sendMessage(params.chatId, "用法：/inbox 或 /inbox 2");
        break;
      }
      const result = await ctx.interaction_inbox({ chat_id: params.chatId, message_id: "", user_id: String(params.from?.id ?? ""),
        chat_type: params.chat_type, thread_id: params.messageThreadId ? String(params.messageThreadId) : undefined }, page);
      if (result.text) await ctx.sendMessage(params.chatId, result.text, { messageThreadId: params.messageThreadId });
      break;
    }

    case "/status":
      await ctx.sendMessage(params.chatId, "📊 Agent status: Running");
      break;

    case "/clear":
      await ctx.clearChat(params.chatId, params.messageThreadId);
      await ctx.sendMessage(params.chatId, "✅ Conversation deleted completely", {
        messageThreadId: params.messageThreadId,
      });
      break;

    default:
      await ctx.sendMessage(params.chatId, `Unknown command: ${params.command}`);
  }
}

/**
 * 将按钮回调交给 Runtime 校验，身份只取 Telegram 认证事件字段。
 * 无效、过期或处理失败的回调也必须应答，避免客户端一直显示加载状态。
 */
export async function handleTelegramCallbackQuery(
  ctx: Pick<TelegramHandlerContext, "logger"> & Pick<MessengerConnectorContext, "receive_interaction"> & Pick<TelegramPlatformClient, "answer_callback_query">,
  callback_query: TelegramUpdate["callback_query"],
): Promise<void> {
  if (!callback_query?.id) return;
  let text = "此操作无效或已过期";
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const message = callback_query.message;
    if (message?.message_id && message.chat?.id && message.chat.type && callback_query.from?.id && callback_query.data) {
      const operation = ctx.receive_interaction({
        chat_id: String(message.chat.id),
        message_id: String(message.message_id),
        user_id: String(callback_query.from.id),
        chat_type: message.chat.type,
        thread_id: message.message_thread_id ? String(message.message_thread_id) : undefined,
        value: callback_query.data,
        event_id: `callback:${callback_query.id}`,
      }).catch((error) => {
        ctx.logger.warn("Telegram 交互回调失败", { error: String(error) });
        return { handled: false, text: "处理失败，请稍后重试" };
      });
      // Runtime 可能需要更新平台消息；及时结束点击等待，耗时操作继续由 Runtime 持有。
      const result = await Promise.race([
        operation,
        new Promise<Awaited<ReturnType<MessengerConnectorContext["receive_interaction"]>>>((resolve) => {
          timeout = setTimeout(() => resolve({ handled: false, text: "处理中，请查看消息更新" }), 2500);
        }),
      ]);
      text = result.text || (result.handled ? "已收到" : text);
    }
  } catch (error) {
    text = "处理失败，请稍后重试";
    ctx.logger.warn("Telegram 交互回调失败", { error: String(error) });
  } finally {
    if (timeout) clearTimeout(timeout);
    await ctx.answer_callback_query(callback_query.id, text);
  }
}
