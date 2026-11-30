/**
 * Feishu 渠道门面。
 *
 * 关键点（中文）
 * - `FeishuBot` 只保留入站授权、命令处理、消息入队与回复编排。
 * - Feishu SDK、token、Open API 查询、附件上传下载已经下沉到 `FeishuPlatformClient`。
 * - 纯入站解析逻辑下沉到 `FeishuInbound`，保持渠道门面聚焦主流程。
 */

import type { MessengerInteractionMessage } from "@/messenger/types/MessengerInteraction.js";
import fs from "fs-extra";
import path from "path";
import { BaseMessengerChannel } from "@/messenger/channels/BaseMessengerChannel.js";
import type {
  ChannelMessengerKeyParams,
  ChannelSendTextParams,
} from "@/messenger/channels/BaseMessengerChannel.js";
import type { MessengerConnectorContext } from "@/messenger/types/MessengerConnector.js";
import type { PowerJsonObject } from "@downcity/city/power";
import type { MessengerChannelTestResult } from "@/messenger/types/ChannelStatus.js";
import type { MessengerConnectorStatus } from "@/messenger/types/MessengerConnector.js";
import type { ParsedFeishuAttachmentCommand } from "@/messenger/types/FeishuAttachment.js";
import type {
  FeishuConfig,
  FeishuMessageEvent,
  FeishuMessagePayloadType,
} from "@/messenger/channels/feishu/types/FeishuChannel.js";
import { parseFeishuAttachments } from "./Shared.js";
import { resolve_messenger_attachment_target } from "../AttachmentPath.js";
import { FeishuPlatformClient } from "./FeishuPlatformClient.js";
import { handleFeishuMessage } from "./FeishuMessageHandler.js";
import { isMissingFeishuSdkDependencyError } from "./FeishuSdk.js";

/**
 * 飞书入站确认 reaction 类型。
 *
 * 说明（中文）
 * - 飞书 reaction API 使用 `emoji_type`，不是直接传 Unicode emoji。
 * - 这里选择 `OK` 作为更轻量的“已收到”反馈。
 */
export const FEISHU_INBOUND_ACK_REACTION_TYPE = "OK";

/**
 * 飞书平台适配器。
 */
export class FeishuBot extends BaseMessengerChannel {
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly domain?: string;
  private readonly dedupeDir: string;
  private readonly platform: FeishuPlatformClient;
  private readonly processingMessages: Set<string> = new Set();
  private readonly processedMessages: Set<string> = new Set();
  private readonly knownChats: Map<
    string,
    { chatId: string; chatType: string; chatTitle?: string }
  > = new Map();

  constructor(
    context: MessengerConnectorContext,
    appId: string,
    appSecret: string,
    domain: string | undefined,
  ) {
    super({ channel: "feishu", context });
    this.appId = appId;
    this.appSecret = appSecret;
    this.domain = domain;
    this.dedupeDir = path.join(context.storage_path, "dedupe");
    this.platform = new FeishuPlatformClient({
      workspace_path: context.workspace_path,
      storage_path: context.storage_path,
      logger: context.logger,
      config: {
        appId: this.appId,
        appSecret: this.appSecret,
        domain: this.domain,
      },
      onMessage: async (data) => {
        await this.handleMessage(data);
      },
      receive_interaction: (input) => this.connector_context.receive_interaction(input),
    });
  }

  /** 创建或更新 Runtime 的问题卡片；终态可显式移除全部按钮。 */
  async send_interaction(input: MessengerInteractionMessage): Promise<string> {
    return this.platform.send_interaction(input);
  }

  protected getMessengerKey(params: ChannelMessengerKeyParams): string {
    return this.buildMessengerKey(params.chatId);
  }

  /** SDK 直连时使用飞书 App ID 作为 issuer。 */
  protected getAccessIssuerFallback(): string {
    return String(this.appId || "").trim();
  }

  protected async sendTextToPlatform(
    params: ChannelSendTextParams,
  ): Promise<void> {
    const chatType = typeof params.chatType === "string" ? params.chatType : "p2p";
    const message_id =
      typeof params.message_id === "string" ? params.message_id : undefined;
    const text = String(params.text ?? "");
    const shouldReplyToMessage = params.reply_to_message === true;

    // 关键点（中文）：附件基准由调用方按当前会话声明，Channel 不自行推断 Workspace。
    const attachment_roots = params.attachment_roots;

    if (shouldReplyToMessage && message_id && chatType !== "p2p") {
      await this.sendMessage(params.chatId, chatType, message_id, text, attachment_roots);
    } else {
      await this.sendMessengerMessage(params.chatId, chatType, text, attachment_roots);
    }
  }

  /**
   * 兼容旧的 per-chat locking 入口。
   */
  private runInChat(_chatKey: string, fn: () => Promise<void>): Promise<void> {
    return fn();
  }

  /**
   * 读取线程级去重集合。
   */
  private async loadDedupeSet(threadId: string): Promise<Set<string>> {
    const file = path.join(this.dedupeDir, `${encodeURIComponent(threadId)}.json`);
    try {
      if (!(await fs.pathExists(file))) return new Set();
      const data = (await fs.readJson(file)) as PowerJsonObject;
      const ids = Array.isArray(data?.ids) ? data.ids : [];
      return new Set(ids.map((value) => String(value)));
    } catch {
      return new Set();
    }
  }

  /**
   * 持久化线程级去重集合。
   */
  private async persistDedupeSet(
    threadId: string,
    set: Set<string>,
  ): Promise<void> {
    const file = path.join(this.dedupeDir, `${encodeURIComponent(threadId)}.json`);
    try {
      await fs.ensureDir(this.dedupeDir);
      const ids = Array.from(set).slice(-800);
      await fs.writeJson(file, { ids }, { spaces: 2 });
    } catch {
      // ignore
    }
  }

  /**
   * 读取 Feishu runtime 快照。
   *
   * 说明（中文）
   * - 启动失败后 linkState 为 error，Runtime 据此判定是否需要自愈重连。
   */
  getExecutorStatus(): MessengerConnectorStatus {
    const runtime = this.platform.getExecutorStatus();
    return {
      ...runtime,
      detail: {
        ...runtime.detail,
        knownMessengerCount: this.knownChats.size,
        dedupeCacheSize: this.processedMessages.size,
      },
    };
  }

  /**
   * 执行 Feishu 连通性测试。
   */
  async testConnection(): Promise<MessengerChannelTestResult> {
    return await this.platform.testConnection();
  }

  /**
   * 启动机器人。
   */
  async start(): Promise<void> {
    if (!this.appId || !this.appSecret) {
      this.logger.warn("Feishu App ID or App Secret not configured, skipping startup");
      return;
    }

    this.logger.info("🤖 Starting Feishu Bot...");
    try {
      await this.platform.start(this.processedMessages);
    } catch (error) {
      if (isMissingFeishuSdkDependencyError(error)) {
        throw error;
      }
      this.logger.error("Failed to start Feishu Bot", { error: String(error) });
    }
  }

  /**
   * 处理入站消息。
   */
  private async handleMessage(data: FeishuMessageEvent): Promise<void> {
    await handleFeishuMessage({
      logger: this.logger,
      buildMessengerKey: (chatId) => this.buildMessengerKey(chatId),
      processedMessages: this.processedMessages,
      processingMessages: this.processingMessages,
      loadDedupeSet: async (threadId) => await this.loadDedupeSet(threadId),
      persistDedupeSet: async (threadId, set) =>
        await this.persistDedupeSet(threadId, set),
      downloadIncomingAttachments: async (params) =>
        await this.platform.downloadIncomingAttachments(params),
      resolveReplyContext: async (params) =>
        await this.platform.resolveReplyContext(params),
      resolveSenderName: async (params) =>
        await this.platform.resolveSenderName(params),
      resolveMessengerTitle: async (chatId) => await this.platform.resolveMessengerTitle(chatId),
      sendInboundAckReaction: async (params) =>
        await this.platform.sendInboundAckReaction(params),
      rememberChat: (threadId, value) => {
        this.knownChats.set(threadId, value);
      },
      receive_interaction: (input) => this.connector_context.receive_interaction(input),
        evaluateIncomingAccess: async (params) =>
        await this.evaluateIncomingAccess(params),
      sendAccessText: async (params) => {
        await this.sendAccessText(params);
      },
      buildAccessBlockedText: (params) =>
        this.buildAccessBlockedText(params),
      runInChat: async (chat_key, fn) => {
        await this.runInChat(chat_key, fn);
      },
      handleCommand: async (params) => {
        await this.handleCommand(
          params.chatId,
          params.chatType,
          params.message_id,
          params.command,
        );
      },
      executeAndReply: async (params) => {
        await this.executeAndReply(
          params.chatId,
          params.chatType,
          params.message_id,
          params.instructions,
          params.actorId,
          params.actorName,
          params.chatTitle,
          params.extra,
        );
      },
      sendErrorMessage: async (params) => {
        await this.sendErrorMessage(
          params.chatId,
          params.chatType,
          params.message_id,
          params.errorText,
        );
      },
    }, data);
  }

  /**
   * 处理命令。
   */
  private async handleCommand(
    chatId: string,
    chatType: string,
    message_id: string,
    command: string,
  ): Promise<void> {
    this.logger.info(`Received Feishu command: ${command}`);

    let responseText = "";
    switch (command.toLowerCase().split(" ")[0]) {
      case "/help":
      case "/帮助":
        responseText = `🤖 Downcity Bot

Available commands:
- /help or /帮助 - View help information
- /status or /状态 - View agent status
- /tasks or /任务 - View task list
- /clear or /清除 - Delete current conversation completely
- <any message> - Execute instruction`;
        break;
      case "/status":
      case "/状态":
        responseText = "📊 Agent status: Running\nTasks: 0\nPending approvals: 0";
        break;
      case "/tasks":
      case "/任务":
        responseText = "📋 Task list\nNo tasks";
        break;
      case "/clear":
      case "/清除":
        await this.clearMessengerByTarget({
          chatId,
          chatType,
        });
        responseText = "✅ Conversation deleted completely";
        break;
      default:
        responseText = `Unknown command: ${command}\nType /help to view available commands`;
    }

    await this.sendMessage(chatId, chatType, message_id, responseText);
  }

  /**
   * 执行指令并回复。
   */
  private async executeAndReply(
    chatId: string,
    chatType: string,
    message_id: string,
    instructions: string,
    actorId?: string,
    actorName?: string,
    chatTitle?: string,
    extra?: PowerJsonObject,
  ): Promise<void> {
    try {
      const { chat_key } = await this.enqueueMessage({
        chatId,
        text: instructions,
        chatType,
        message_id,
        user_id: actorId,
        username: actorName,
        chatTitle,
        ...(extra ? { extra } : {}),
      });

      this.knownChats.set(chat_key, {
        chatId,
        chatType,
        ...(chatTitle ? { chatTitle } : {}),
      });
    } catch (error) {
      await this.sendErrorMessage(
        chatId,
        chatType,
        message_id,
        `Execution error: ${String(error)}`,
      );
    }
  }

  /**
   * 回复消息。
   */
  async sendMessage(
    chatId: string,
    chatType: string,
    message_id: string,
    text: string,
    attachment_roots?: string[],
  ): Promise<void> {
    const parsed = parseFeishuAttachments(text);
    await this.sendParsedMessage(chatId, chatType, message_id, parsed.segments, attachment_roots);
  }

  /**
   * 普通发送消息。
   */
  async sendMessengerMessage(
    chatId: string,
    chatType: string,
    text: string,
    attachment_roots?: string[],
  ): Promise<void> {
    const parsed = parseFeishuAttachments(text);
    await this.sendParsedMessage(chatId, chatType, undefined, parsed.segments, attachment_roots);
  }

  /**
   * 按正文与附件的真实顺序发送。
   */
  private async sendParsedMessage(
    chatId: string,
    chatType: string,
    message_id: string | undefined,
    segments: Array<
      | {
          kind: "text";
          text: string;
        }
      | {
          kind: "attachment";
          attachment: ParsedFeishuAttachmentCommand;
        }
    >,
    attachment_roots?: string[],
  ): Promise<void> {
    for (const segment of segments) {
      if (segment.kind === "text") {
        const normalizedText = String(segment.text || "").trim();
        if (!normalizedText) continue;
        await this.sendPlatformMessage(chatId, chatType, message_id, "text", {
          text: normalizedText,
        });
        continue;
      }

      try {
        // 关键点（中文）：路径解析发生在送入平台之前，且与 Telegram 共用同一套基准与越界校验。
        // 解析后的绝对路径再交给平台层读取，平台层不需要理解 Workspace 或根目录概念。
        const target = resolve_messenger_attachment_target({
          path_or_url: segment.attachment.pathOrUrl,
          ...(attachment_roots ? { roots: attachment_roots } : {}),
          fallback_root: this.rootPath,
        });
        await this.sendAttachment(chatId, chatType, message_id, {
          ...segment.attachment,
          pathOrUrl: target.path,
        });
      } catch (error) {
        // 关键点（中文）：附件失败必须上抛，不能降级成一条 "❌ ..." 文本后正常返回。
        // 降级会让 Outbox 记为已投递，Agent 无法感知文件未送达。
        // 抛出原错误而不包装，以保留 OutboundHttpError 的 timeout / connect / proxy 诊断字段。
        this.logger.error("Failed to send Feishu attachment", {
          path: segment.attachment.pathOrUrl,
          error: String(error),
        });
        throw error;
      }
    }
  }

  /**
   * 发送单个附件。
   */
  async sendAttachment(
    chatId: string,
    chatType: string,
    message_id: string | undefined,
    attachment: ParsedFeishuAttachmentCommand,
  ): Promise<void> {
    await this.platform.sendAttachment(chatId, chatType, message_id, attachment);
  }

  /**
   * 发送底层平台消息。
   */
  async sendPlatformMessage(
    chatId: string,
    chatType: string,
    message_id: string | undefined,
    msgType: FeishuMessagePayloadType,
    content: Record<string, unknown> | string,
  ): Promise<void> {
    await this.platform.sendPlatformMessage(chatId, chatType, message_id, msgType, content);
  }

  /**
   * 发送统一错误文本。
   */
  private async sendErrorMessage(
    chatId: string,
    chatType: string,
    message_id: string,
    errorText: string,
  ): Promise<void> {
    await this.sendMessage(chatId, chatType, message_id, `❌ ${errorText}`);
  }

  /**
   * 停止机器人。
   */
  async stop(): Promise<void> {
    await this.platform.stop();
    this.processedMessages.clear();
  }

  /**
   * 生成 chat_key。
   */
  private buildMessengerKey(chatId: string): string {
    return `feishu-chat-${chatId}`;
  }
}

/**
 * 创建飞书机器人实例。
 */
export async function createFeishuBot(
  config: FeishuConfig,
  context: MessengerConnectorContext,
): Promise<FeishuBot | null> {
  if (!config.enabled || !config.appId || !config.appSecret) {
    return null;
  }

  return new FeishuBot(context, config.appId, config.appSecret, config.domain);
}
