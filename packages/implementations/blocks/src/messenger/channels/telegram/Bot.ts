/**
 * Telegram 渠道门面。
 *
 * 关键点（中文）
 * - `TelegramBot` 只保留入站授权、命令分发、消息入队与回复编排。
 * - polling、runtime 状态、webhook 清理、自愈重试已下沉到 `TelegramPlatformClient`。
 * - chat_key / audit / mention 清理 / 附件保存已下沉到 `TelegramInbound`。
 */

import type { MessengerChannelContentParams } from "../../types/MessengerContent.js";
import type { MessengerInteractionMessage } from "../../types/MessengerInteraction.js";
import { BaseMessengerChannel } from "../BaseMessengerChannel.js";
import type { MessengerConnectorStatus } from "../../types/MessengerConnector.js";
import type {
  ChannelMessengerKeyParams,
  ChannelSendActionParams,
  ChannelSendTextParams,
} from "../BaseMessengerChannel.js";
import {
  handleTelegramCallbackQuery,
  handleTelegramCommand,
} from "./Handlers.js";
import {
  type TelegramConfig,
  type TelegramUpdate,
  type TelegramUser,
} from "./Shared.js";
import type { MessengerConnectorContext } from "../../types/MessengerConnector.js";
import type { BlockJsonObject } from "@downcity/city/block";
import type { MessengerChannelTestResult } from "../../types/ChannelStatus.js";
import {
  buildTelegramMessengerKey,
  parseTelegramMessageId,
} from "./TelegramInbound.js";
import { TelegramPlatformClient } from "./TelegramPlatformClient.js";
import {
  drainTelegramPendingUpdatesToHistory,
  type TelegramPendingDrainReason,
} from "./TelegramPendingUpdates.js";
import { handleTelegramMessage } from "./TelegramMessageHandler.js";

/**
 * Telegram 平台适配器。
 */
export class TelegramBot extends BaseMessengerChannel {
  /**
   * 入站确认 reaction。
   */
  private static readonly INBOUND_ACK_EMOJI = "👀";

  private readonly botToken: string;
  private readonly platform: TelegramPlatformClient;
  private startTask: Promise<void> | null = null;
  private startupGeneration = 0;

  constructor(context: MessengerConnectorContext, botToken: string) {
    super({ channel: "telegram", context });
    this.botToken = botToken;
    this.platform = new TelegramPlatformClient({
      workspace_path: context.workspace_path,
      storage_path: context.storage_path,
      logger: context.logger,
      botToken,
      onMessage: async (message) => {
        await this.handleMessage(message);
      },
      onCallbackQuery: async (callbackQuery) => {
        await this.handleCallbackQuery(callbackQuery);
      },
      onWebhookConflictResolved: async () => {
        await this.drainPendingUpdatesToHistory({ reason: "webhook_conflict" });
      },
    });
  }

  /** 创建或更新 Runtime 的问题消息，终态更新可移除全部按钮。 */
  async send_interaction(input: MessengerInteractionMessage): Promise<string> {
    return this.platform.send_interaction(input);
  }

  protected getMessengerKey(params: ChannelMessengerKeyParams): string {
    return buildTelegramMessengerKey(params.chatId, params.messageThreadId);
  }

  /** SDK 直连时使用 Telegram Bot ID 作为 issuer。 */
  protected getAccessIssuerFallback(): string {
    return String(this.platform.getBotId() || "").trim();
  }

  protected async sendTextToPlatform(
    params: ChannelSendTextParams,
  ): Promise<void> {
    const replyToMessageId =
      params.reply_to_message === true
        ? parseTelegramMessageId(params.message_id)
        : undefined;
    await this.sendMessage(params.chatId, params.text, {
      messageThreadId: params.messageThreadId,
      ...(typeof replyToMessageId === "number" ? { replyToMessageId } : {}),
    });
  }

  /** 主动发送有序内容；附件路径仅使用本次调用声明的 roots。 */
  protected async sendContentToPlatform(params: MessengerChannelContentParams): Promise<string | undefined> {
    return await this.platform.send_content(params);
  }

  /**
   * Telegram 支持 chat action（typing / react）。
   */
  protected async sendActionToPlatform(
    params: ChannelSendActionParams,
  ): Promise<void> {
    if (params.action === "typing") {
      await this.platform.sendMessengerAction(params.chatId, "typing", {
        messageThreadId: params.messageThreadId,
      });
      return;
    }
    if (params.action !== "react") return;

    const message_id = parseTelegramMessageId(params.message_id);
    if (!message_id) {
      throw new Error(
        "Telegram reaction requires a numeric message_id. Provide --message-id or ensure chat meta has latest message_id.",
      );
    }
    await this.platform.setMessageReaction(params.chatId, message_id, {
      emoji: params.reactionEmoji,
      isBig: params.reactionIsBig === true,
    });
  }

  /**
   * 兼容旧的 per-chat locking 入口。
   */
  private runInChat(_chatKey: string, fn: () => Promise<void>): Promise<void> {
    return fn();
  }

  /**
   * 读取 runtime 快照。
   */
  getExecutorStatus(): MessengerConnectorStatus {
    return this.platform.getExecutorStatus();
  }

  /**
   * 连接性测试。
   */
  async testConnection(): Promise<MessengerChannelTestResult> {
    return await this.platform.testConnection();
  }

  /**
   * 启动 Telegram polling。
   */
  async start(): Promise<void> {
    if (!this.botToken) {
      this.logger.warn("Telegram Bot Token not configured, skipping startup");
      return;
    }
    if (this.startTask) return;

    this.logger.info("🤖 Starting Telegram Bot...");
    this.platform.markStartupStarted();
    const startupGeneration = ++this.startupGeneration;
    // 关键点（中文）：Telegram 网络初始化不能阻塞 Agent RPC/gateway ready。
    this.startTask = this.startInBackground(startupGeneration);
  }

  /**
   * 后台启动 Telegram polling。
   */
  private async startInBackground(startupGeneration: number): Promise<void> {
    try {
      await this.platform.preparePolling();
      await this.drainPendingUpdatesToHistory({ reason: "startup" });
      if (startupGeneration !== this.startupGeneration) {
        return;
      }
      this.platform.startPollingLoop();
      this.platform.markStartupSucceeded();
    } catch (error) {
      if (startupGeneration !== this.startupGeneration) return;
      this.platform.markStartupFailed(error);
      this.logger.error("Failed to start Telegram Bot", {
        error: String(error),
      });
      await this.platform.stop();
    } finally {
      this.startTask = null;
    }
  }

  /**
   * 把离线期间积压 updates 只入队，不执行/不回复。
   */
  private async drainPendingUpdatesToHistory(params: {
    reason: TelegramPendingDrainReason;
  }): Promise<void> {
    await drainTelegramPendingUpdatesToHistory({
      reason: params.reason,
      platform: this.platform,
      logger: this.logger,
      enqueueAuditMessage: async (message) => {
        await this.enqueueAuditMessage(message);
      },
    });
  }

  /**
   * 处理普通消息。
   */
  private async handleMessage(
    message: TelegramUpdate["message"],
  ): Promise<void> {
    await handleTelegramMessage(
      {
        logger: this.logger,
        inboundAckEmoji: TelegramBot.INBOUND_ACK_EMOJI,
        platform: this.platform,
        receive_interaction: (input) => this.connector_context.receive_interaction(input),
        evaluateIncomingAccess: async (params) =>
          await this.evaluateIncomingAccess(params),
        sendAccessText: async (params) => {
          await this.sendAccessText(params);
        },
        buildAccessBlockedText: (params) =>
          this.buildAccessBlockedText(params),
        enqueueAuditMessage: async (params) => {
          await this.enqueueAuditMessage(params);
        },
        runInChat: async (chat_key, fn) => {
          await this.runInChat(chat_key, fn);
        },
        handleCommand: async (params) => {
          await this.handleCommand(
            params.chatId,
            params.command,
            params.from,
            params.messageThreadId,
            message?.chat.type,
          );
        },
        executeAndReply: async (params) => {
          await this.executeAndReply(
            params.is_owner,
            params.chatId,
            params.instructions,
          params.files,
            params.from,
            params.chatTitle,
            params.message_id,
            params.chatType,
            params.messageThreadId,
            params.receivedAt,
            params.extra,
          );
        },
      },
      message,
    );
  }

  /**
   * 命令分发。
   */
  private async handleCommand(
    chatId: string,
    command: string,
    from?: TelegramUser,
    messageThreadId?: number,
    chat_type?: string,
  ): Promise<void> {
    await handleTelegramCommand(
      {
        logger: this.logger,
        sendMessage: (chatIdInput, text, opts) =>
          this.sendMessage(chatIdInput, text, opts),
        interaction_inbox: (input, page) => this.connector_context.interaction_inbox(input, page),
        clearChat: async (chatIdInput, threadIdInput) => {
          await this.clearMessengerByTarget({
            chatId: chatIdInput,
            ...(typeof threadIdInput === "number"
              ? { messageThreadId: threadIdInput }
              : {}),
          });
        },
      },
      { chatId, command, from, messageThreadId, chat_type },
    );
  }

  /**
   * callback_query 分发。
   */
  private async handleCallbackQuery(
    callbackQuery: TelegramUpdate["callback_query"],
  ): Promise<void> {
    await handleTelegramCallbackQuery(
      {
        logger: this.logger,
        receive_interaction: (input) => this.connector_context.receive_interaction(input),
        answer_callback_query: (callback_query_id, text) =>
          this.platform.answer_callback_query(callback_query_id, text),
      },
      callbackQuery,
    );
  }

  /**
   * 执行并回复。
   */
  private async executeAndReply(
    is_owner: boolean,
    chatId: string,
    instructions: string,
    files: import("../../runtime/InboundFiles.js").InboundFile[],
    from?: TelegramUser,
    chatTitle?: string,
    message_id?: string,
    chatType?: NonNullable<TelegramUpdate["message"]>["chat"]["type"],
    messageThreadId?: number,
    receivedAt?: string,
    extra?: BlockJsonObject,
  ): Promise<void> {
    try {
      const user_id = from?.id ? String(from.id) : undefined;
      const username = from?.username ? String(from.username) : undefined;
      await this.enqueueMessage({
        is_owner,
        chatId,
        text: instructions,
        files,
        chatType,
        message_id,
        messageThreadId,
        user_id,
        username,
        receivedAt,
        chatTitle,
        ...(extra ? { extra } : {}),
      });
    } catch (error) {
      await this.sendMessage(chatId, `❌ Execution error: ${String(error)}`, {
        messageThreadId,
      });
    }
  }

  /**
   * 发送普通消息。
   */
  async sendMessage(
    chatId: string,
    text: string,
    opts?: { messageThreadId?: number; replyToMessageId?: number },
  ): Promise<void> {
    await this.platform.sendMessage(chatId, text, opts);
  }

  /**
   * 发送 inline keyboard。
   */
  async sendMessageWithInlineKeyboard(
    chatId: string,
    text: string,
    buttons: Array<{ text: string; callback_data: string }>,
    opts?: { messageThreadId?: number },
  ): Promise<void> {
    await this.platform.sendMessageWithInlineKeyboard(chatId, text, buttons, opts);
  }

  /**
   * 停止 Telegram bot。
   */
  async stop(): Promise<void> {
    this.startupGeneration += 1;
    await this.platform.stop();
  }
}

/**
 * 创建 Telegram bot。
 */
export function createTelegramBot(
  config: TelegramConfig,
  context: MessengerConnectorContext,
): TelegramBot | null {
  if (!config.enabled || !config.botToken || config.botToken === "${}") {
    return null;
  }
  return new TelegramBot(context, config.botToken);
}
