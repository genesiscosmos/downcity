/**
 * FeishuPlatformClient：飞书平台连接与消息能力封装。
 *
 * 关键点（中文）
 * - 负责 SDK client / WS client、token 缓存、启动停止与 runtime 状态。
 * - 查询类能力与发送类能力已经拆到旁路模块，当前文件只保留平台宿主职责。
 * - `FeishuBot` 只调用这里暴露的平台能力，不再直接持有底层 Feishu 连接细节。
 */

import type { MessengerInteractionMessage } from "@/messenger/types/MessengerInteraction.js";
import type { FeishuCardActionEvent } from "./types/FeishuInteraction.js";
import type { MessengerConnectorContext } from "@/messenger/types/MessengerConnector.js";
import { FEISHU_CARD_CALLBACK_AVAILABLE, send_feishu_interaction, handle_feishu_card_action } from "./FeishuInteraction.js";
import type { PowerLogger } from "@downcity/city/power";
import { outbound_http_fetch } from "@downcity/city/http";
import type {
  FeishuConfig,
  FeishuDownloadedAttachment,
  FeishuMessageEvent,
  FeishuMessagePayloadType,
} from "@/messenger/channels/feishu/types/FeishuChannel.js";
import type { MessengerChannelTestResult } from "@/messenger/types/ChannelStatus.js";
import type { MessengerConnectorStatus } from "@/messenger/types/MessengerConnector.js";
import type { ParsedFeishuAttachmentCommand } from "@/messenger/types/FeishuAttachment.js";
import type { FeishuIncomingAttachmentDescriptor } from "@/messenger/types/FeishuInboundAttachment.js";
import type { InboundReplyContext } from "@/messenger/types/ReplyContext.js";
import {
  downloadFeishuIncomingAttachments,
  resolveFeishuMessengerTitle,
  resolveFeishuReplyContext,
  resolveFeishuSenderName,
} from "./FeishuPlatformLookup.js";
import {
  sendFeishuAttachment,
  sendFeishuPlatformMessage,
} from "./FeishuPlatformMessaging.js";
import { loadFeishuSdk } from "./FeishuSdk.js";
import type {
  FeishuSdkClient,
  FeishuSdkWsClient,
} from "./types/FeishuSdk.js";

const FEISHU_INBOUND_ACK_REACTION_TYPE = "OK";

/**
 * Feishu 平台 client 构造参数。
 */
export interface FeishuPlatformClientOptions {
  /** 当前 Connector 使用的 Workspace 根目录。 */
  workspace_path: string;
  /** 当前 Connector 私有数据目录。 */
  storage_path: string;
  /** Messenger Power 生命周期日志器。 */
  logger: PowerLogger;
  /**
   * 飞书渠道配置。
   */
  config: Pick<FeishuConfig, "appId" | "appSecret" | "domain">;
  /**
   * 入站消息回调。
   */
  onMessage: (data: FeishuMessageEvent) => Promise<void>;
  /** Runtime 接收真实平台交互事件的入口。 */
  receive_interaction: MessengerConnectorContext["receive_interaction"];
}

/**
 * 飞书平台 client。
 */
export class FeishuPlatformClient {
  private readonly rootPath: string;
  private readonly dataPath: string;
  private readonly logger: PowerLogger;
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly domain?: string;
  private readonly onMessage: (data: FeishuMessageEvent) => Promise<void>;

  /** 回调处理器不解释业务，只调用所属 Connector。 */
  private readonly receive_interaction: MessengerConnectorContext["receive_interaction"];
  /** 来自真实入站消息的聊天类型缓存，不从按钮数据恢复。 */
  private readonly interaction_chat_types = new Map<string, string>();

  private client: FeishuSdkClient | null = null;
  private wsClient: FeishuSdkWsClient | null = null;
  private isRunning = false;
  private messageCleanupInterval: NodeJS.Timeout | null = null;
  private appAccessToken = "";
  private appAccessTokenExpiresAtMs = 0;
  /** 最近一次启动失败原因；成功启动后清空。 */
  private lastStartupError: string | null = null;
  private readonly chatTitleByMessengerId: Map<string, string> = new Map();
  private readonly senderNameBySenderKey: Map<string, string> = new Map();
  private readonly lookupWarnings: Set<string> = new Set();

  constructor(options: FeishuPlatformClientOptions) {
    this.rootPath = options.workspace_path;
    this.dataPath = options.storage_path;
    this.logger = options.logger;
    this.appId = options.config.appId;
    this.appSecret = options.config.appSecret;
    this.domain = options.config.domain;
    this.onMessage = options.onMessage;
    this.receive_interaction = options.receive_interaction;
  }

  /**
   * 获取 runtime 快照。
   *
   * 说明（中文）
   * - 启动失败时 linkState 为 error 并附带可展示原因，Runtime 据此触发自愈重连。
   */
  getExecutorStatus(): MessengerConnectorStatus {
    const running = this.isRunning;
    const hasClients = Boolean(this.client && this.wsClient);
    const linkState: MessengerConnectorStatus["linkState"] = this.lastStartupError
      ? "error"
      : running && hasClients
        ? "connected"
        : running
          ? "connecting"
          : "disconnected";
    return {
      running,
      linkState,
      statusText: this.lastStartupError
        ? "start_failed"
        : linkState === "connected"
          ? "ws_online"
          : linkState === "connecting"
            ? "starting"
            : "stopped",
      ...(this.lastStartupError ? { link_error: this.lastStartupError } : {}),
      detail: {
        hasClient: Boolean(this.client),
        hasWsClient: Boolean(this.wsClient),
        interaction_card_callbacks: FEISHU_CARD_CALLBACK_AVAILABLE,
        cachedMessengerTitleCount: this.chatTitleByMessengerId.size,
        cachedSenderNameCount: this.senderNameBySenderKey.size,
        lastStartupError: this.lastStartupError,
      },
    };
  }

  /**
   * 连通性测试。
   */
  async testConnection(): Promise<MessengerChannelTestResult> {
    const startedAt = Date.now();
    if (!this.appId || !this.appSecret) {
      return {
        channel: "feishu",
        success: false,
        testedAtMs: startedAt,
        message: "App credentials are missing",
      };
    }

    const domain = this.domain || "https://open.feishu.cn";
    const endpoint = `${domain.replace(/\/+$/, "")}/open-apis/auth/v3/app_access_token/internal`;
    try {
      const response = await outbound_http_fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          app_id: this.appId,
          app_secret: this.appSecret,
        }),
      });
      const raw = await response.text();
      const now = Date.now();
      let code: number | undefined;
      let msg: string | undefined;
      try {
        const parsed = JSON.parse(raw) as { code?: number; msg?: string };
        code = typeof parsed.code === "number" ? parsed.code : undefined;
        msg = typeof parsed.msg === "string" ? parsed.msg : undefined;
      } catch {
        // ignore parse error
      }

      if (response.ok && (code === 0 || code === undefined)) {
        return {
          channel: "feishu",
          success: true,
          testedAtMs: now,
          latencyMs: now - startedAt,
          message: "Connected to Feishu Open API",
          detail: {
            httpStatus: response.status,
            code: code ?? null,
          },
        };
      }

      return {
        channel: "feishu",
        success: false,
        testedAtMs: now,
        latencyMs: now - startedAt,
        message: `Feishu API check failed: HTTP ${response.status}${msg ? ` ${msg}` : ""}`,
        detail: {
          httpStatus: response.status,
          code: code ?? null,
        },
      };
    } catch (error) {
      const now = Date.now();
      return {
        channel: "feishu",
        success: false,
        testedAtMs: now,
        latencyMs: now - startedAt,
        message: `Feishu API check failed: ${String(error)}`,
      };
    }
  }

  /**
   * 启动平台连接。
   */
  async start(processedMessages: Set<string>): Promise<void> {
    if (this.isRunning) {
      this.logger.warn("Feishu Bot is already running, skipping duplicate startup");
      return;
    }

    try {
      await this.startUnsafe(processedMessages);
      this.lastStartupError = null;
    } catch (error) {
      // 关键点（中文）：启动失败必须落到 runtime 状态，否则 UI 会一直停在“连接中”。
      this.lastStartupError = error instanceof Error ? error.message : String(error);
      this.isRunning = false;
      this.wsClient?.close({ force: true });
      this.client = null;
      this.wsClient = null;
      throw error;
    }
  }

  /** 执行真实的飞书 SDK 启动流程。 */
  private async startUnsafe(processedMessages: Set<string>): Promise<void> {
    this.isRunning = true;
    const baseConfig = {
      appId: this.appId,
      appSecret: this.appSecret,
      domain: this.domain || "https://open.feishu.cn",
    };
    const feishu_sdk = loadFeishuSdk();
    this.client = new feishu_sdk.Client(baseConfig);

    const eventDispatcher = new feishu_sdk.EventDispatcher({}).register({
      "im.message.receive_v1": async (data: unknown) => {
        const event = data as FeishuMessageEvent;
        if (event.message?.chat_id && event.message.chat_type) {
          this.interaction_chat_types.set(event.message.chat_id, event.message.chat_type);
          if (this.interaction_chat_types.size > 1000) {
            this.interaction_chat_types.delete(this.interaction_chat_types.keys().next().value!);
          }
        }
        await this.onMessage(event);
      },
      "card.action.trigger": async (data: unknown) => {
        const event = data as FeishuCardActionEvent;
        const client = this.client;
        if (!client) return { toast: { type: "error", content: "连接已关闭，请稍后重试" } };
        return handle_feishu_card_action(
          client, event, this.receive_interaction, this.logger,
          this.interaction_chat_types.get(event.context?.open_chat_id || ""),
        );
      },
    });

    // 当前公开 SDK 长连接不支持卡片回调；Runtime 必须根据能力标志 gate 按钮交互。
    this.wsClient = new feishu_sdk.WSClient(baseConfig);
    await this.wsClient.start({ eventDispatcher });
    if (!this.isRunning) {
      this.wsClient?.close({ force: true });
      return;
    }
    this.logger.info("Feishu Bot started, using long connection mode");

    this.messageCleanupInterval = setInterval(() => {
      if (processedMessages.size > 1000) {
        processedMessages.clear();
        this.logger.debug("Cleared message deduplication cache");
      }
    }, 5 * 60 * 1000);
  }

  /**
   * 停止平台连接。
   */
  async stop(): Promise<void> {
    this.isRunning = false;
    this.lastStartupError = null;
    this.interaction_chat_types.clear();
    if (this.messageCleanupInterval) {
      clearInterval(this.messageCleanupInterval);
      this.messageCleanupInterval = null;
    }
    const ws_client = this.wsClient;
    this.wsClient = null;
    this.client = null;
    if (ws_client) {
      ws_client.close({ force: true });
      this.logger.info("Feishu Bot stopped");
    }
  }

  /**
   * 给入站消息补一个轻量 ack reaction。
   */
  async sendInboundAckReaction(params: { message_id?: string }): Promise<void> {
    const message_id = String(params.message_id || "").trim();
    if (!message_id || !this.client?.im?.v1?.messageReaction?.create) return;
    try {
      await this.client.im.v1.messageReaction.create({
        path: { message_id: message_id },
        data: {
          reaction_type: {
            emoji_type: FEISHU_INBOUND_ACK_REACTION_TYPE,
          },
        },
      });
    } catch (error) {
      this.logger.warn("飞书入站 ack reaction 失败，继续处理消息", {
        message_id,
        reactionType: FEISHU_INBOUND_ACK_REACTION_TYPE,
        error: String(error),
      });
    }
  }

  /**
   * 解析发送者姓名。
   */
  async resolveSenderName(params: {
    senderId?: string;
    idType?: "open_id" | "user_id" | "union_id";
    chatId?: string;
  }): Promise<string | undefined> {
    return resolveFeishuSenderName(this.getLookupDeps(), params);
  }

  /**
   * 解析群聊/会话标题。
   */
  async resolveMessengerTitle(chatId: string): Promise<string | undefined> {
    return resolveFeishuMessengerTitle(this.getLookupDeps(), chatId);
  }

  /**
   * 查询 reply 的父消息上下文。
   */
  async resolveReplyContext(params: {
    parentMessageId?: string;
  }): Promise<InboundReplyContext | undefined> {
    return resolveFeishuReplyContext(this.getLookupDeps(), params);
  }

  /**
   * 下载入站附件。
   */
  async downloadIncomingAttachments(params: {
    message_id: string;
    attachments: FeishuIncomingAttachmentDescriptor[];
  }): Promise<FeishuDownloadedAttachment[]> {
    return downloadFeishuIncomingAttachments(this.getLookupDeps(), params);
  }

  /**
   * 发送附件。
   */
  async sendAttachment(
    chatId: string,
    chatType: string,
    message_id: string | undefined,
    attachment: ParsedFeishuAttachmentCommand,
  ): Promise<void> {
    return sendFeishuAttachment(this.getMessagingDeps(), chatId, chatType, message_id, attachment);
  }

  /** 创建或更新一条交互卡片，返回平台消息 ID。 */
  async send_interaction(input: MessengerInteractionMessage): Promise<string> {
    if (!this.client) throw new Error("Feishu client is not connected");
    return send_feishu_interaction(this.client, input);
  }

  /** 发送普通平台消息。 */
  async sendPlatformMessage(
    chatId: string,
    chatType: string,
    message_id: string | undefined,
    msgType: FeishuMessagePayloadType,
    content: Record<string, unknown> | string,
  ): Promise<void> {
    return sendFeishuPlatformMessage(
      this.getMessagingDeps(),
      chatId,
      chatType,
      message_id,
      msgType,
      content,
    );
  }

  /**
   * 获取 tenant_access_token。
   */
  private async getAppAccessToken(): Promise<string | undefined> {
    const now = Date.now();
    if (this.appAccessToken && this.appAccessTokenExpiresAtMs > now + 10_000) {
      return this.appAccessToken;
    }

    const domain = this.getNormalizedDomain();
    try {
      const response = await outbound_http_fetch(
        `${domain}/open-apis/auth/v3/tenant_access_token/internal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            app_id: this.appId,
            app_secret: this.appSecret,
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as
        | {
            code?: number;
            tenant_access_token?: string;
            expire?: number;
            msg?: string;
          }
        | null;
      const token =
        typeof payload?.tenant_access_token === "string"
          ? payload.tenant_access_token.trim()
          : "";
      if (!response.ok || payload?.code !== 0 || !token) {
        this.logger.debug("Feishu tenant_access_token 获取失败", {
          httpStatus: response.status,
          code: payload?.code,
          msg: payload?.msg,
        });
        return undefined;
      }

      const expireSeconds =
        typeof payload?.expire === "number" && Number.isFinite(payload.expire)
          ? payload.expire
          : 7200;
      this.appAccessToken = token;
      this.appAccessTokenExpiresAtMs = Date.now() + Math.max(60, expireSeconds) * 1000;
      return token;
    } catch {
      return undefined;
    }
  }

  /**
   * 为 lookup helper 构造依赖集合。
   */
  private getLookupDeps() {
    return {
      dataPath: this.dataPath,
      logger: this.logger,
      client: this.client,
      getAppAccessToken: () => this.getAppAccessToken(),
      getNormalizedDomain: () => this.getNormalizedDomain(),
      senderNameBySenderKey: this.senderNameBySenderKey,
      chatTitleByMessengerId: this.chatTitleByMessengerId,
      lookupWarnings: this.lookupWarnings,
    };
  }

  /**
   * 为 messaging helper 构造依赖集合。
   */
  private getMessagingDeps() {
    return {
      rootPath: this.rootPath,
      logger: this.logger,
      client: this.client,
      getAppAccessToken: () => this.getAppAccessToken(),
      getNormalizedDomain: () => this.getNormalizedDomain(),
    };
  }

  /**
   * 归一化 domain。
   */
  private getNormalizedDomain(): string {
    return (this.domain || "https://open.feishu.cn").replace(/\/+$/, "");
  }
}
