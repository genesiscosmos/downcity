/**
 * Messenger channel 基类。
 *
 * 关键点（中文）
 * - 通过 Account 级 Connector Context 显式注入 runtime 依赖。
 * - 基类只保留 Messenger Access、平台发送与标准化入站回调。
 * - 不持有 Agent PowerContext，也不访问 Agent Session 或 Messenger Store。
 */

import type { MessengerChannelContentParams } from "@/messenger/types/MessengerContent.js";
import type { MessengerInteractionMessage } from "@/messenger/types/MessengerInteraction.js";
import type {
  MessengerDispatchAction,
  MessengerDispatchChannel,
  MessengerDispatchSendActionParams,
} from "@/messenger/types/MessengerDispatcher.js";
import type { PowerLogger } from "@downcity/city/power";
import type { MessengerAccessDecision } from "@/messenger/types/MessengerAccess.js";
import type {
  ChannelUserMessageMeta,
  MessengerConnectorContext,
} from "@/messenger/types/MessengerConnector.js";

/**
 * Channel chat_key 计算入参。
 *
 * 说明（中文）
 * - chatId 必填；其余字段用于区分 topic/thread/消息上下文。
 * - 不同平台可按需消费这些字段。
 */
export type ChannelMessengerKeyParams = {
  chatId: string;
  messageThreadId?: number;
  chatType?: string;
  message_id?: string;
};

export type ChannelSendTextParams = ChannelMessengerKeyParams & {
  text: string;
  reply_to_message?: boolean;
};

export type ChannelSendActionParams = ChannelMessengerKeyParams & {
  action: MessengerDispatchAction;
  reactionEmoji?: string;
  reactionIsBig?: boolean;
};

/**
 * 入站消息统一结构（跨平台最小公共字段）。
 *
 * 说明（中文）
 * - chatId 是平台原始会话标识（非 session_id）。
 * - messageThreadId 用于支持 topic / thread 细粒度并发。
 * - 该结构只描述“接收侧”，不包含平台发送参数。
 */
export type IncomingMessengerMessage = {
  /** 此条消息入站时由 Bot 账号确认的本人身份；缺失时不能视为本人。 */
  is_owner?: boolean;
  /** 已通过准入并暂存在本账号私有目录的附件。 */
  files?: import("../runtime/InboundFiles.js").InboundFile[];
  chatId: string;
  text: string;
  chatType?: string;
  message_id?: string;
  messageThreadId?: number;
  user_id?: string;
  username?: string;
  /**
   * 当前消息接收时间。
   *
   * 说明（中文）
   * - 推荐传入 ISO8601 字符串。
   * - 渠道能拿到平台消息时间时优先使用平台时间，否则使用收到/入队时刻。
   */
  receivedAt?: string;
  /**
   * 用户时区。
   *
   * 说明（中文）
   * - 仅在上游显式提供时传入。
   * - 第三方 IM 平台 bot 通常不会直接提供该字段。
   */
  userTimezone?: string;
  /**
   * 会话展示名（群名/频道名/私聊对象名）。
   *
   * 说明（中文）
   * - 由各平台适配器 best-effort 提供。
   * - 用于 Context 列表展示，不参与路由。
   */
  chatTitle?: string;
  /**
   * 入站附加元信息。
   *
   * 说明（中文）
   * - 用于透传 reply 上下文等平台特有信息。
   * - 会进入 history / context metadata，但不改变基础路由语义。
   */
  extra?: ChannelUserMessageMeta;
};

/**
 * 入站 Messenger Access 判定输入。
 */
export type IncomingMessengerAccessParams = {
  /** 原消息是否为显式请求本人配对码的私聊命令。 */
  pairing?: boolean;
  chatId: string;
  chatType?: string;
  user_id?: string;
  username?: string;
  chatTitle?: string;
};

/**
 * 入站 Messenger Access 判定结果。
 */
export type IncomingMessengerAccessResult = MessengerAccessDecision;

/**
 * Messenger channel 基类。
 */
export abstract class BaseMessengerChannel {
  readonly channel: MessengerDispatchChannel;
  protected readonly connector_context: MessengerConnectorContext;
  protected readonly rootPath: string;
  protected readonly dataPath: string;
  protected readonly logger: PowerLogger;
  private readonly access_notice_sent_at = new Map<string, number>();

  protected constructor(params: {
    channel: MessengerDispatchChannel;
    context: MessengerConnectorContext;
  }) {
    this.channel = params.channel;
    this.connector_context = params.context;
    this.rootPath = params.context.workspace_path;
    this.dataPath = params.context.storage_path;
    this.logger = params.context.logger;
  }

  /** 创建或更新原问题消息；空按钮数组使旧操作失效。 */
  abstract send_interaction(input: MessengerInteractionMessage): Promise<string>;

  protected abstract getMessengerKey(params: ChannelMessengerKeyParams): string;

  protected abstract sendTextToPlatform(
    params: ChannelSendTextParams,
  ): Promise<void>;

  /** 预检全部内容再按序发送。若整个交付只产生一条可识别的平台消息，返回其 ID。 */
  protected abstract sendContentToPlatform(
    params: MessengerChannelContentParams,
  ): Promise<string | void>;

  /**
   * SDK 未绑定 City Messenger Account 时的平台稳定 issuer 回退值。
   */
  protected getAccessIssuerFallback(): string {
    return "";
  }

  /**
   * 格式化 Messenger Access 中需要原样展示的值。
   *
   * 说明（中文）
   * - 默认返回纯文本，避免通用层绑定具体平台的富文本语法。
   * - 支持富文本的平台可覆写此方法，确保标识符和命令可被准确展示、复制。
   */
  protected format_access_code(value: string): string {
    return value;
  }

  protected sendActionToPlatform?(
    params: ChannelSendActionParams,
  ): Promise<void>;

  /**
   * 发送 Messenger Access 提示文本。
   *
   * 关键点（中文）
   * - 群聊调用方传入来源消息 ID，以回复关系指明被阻止的发送者；私聊沿用普通提示。
   * - 限频只控制反馈，不缓存准入结果；每条消息仍由 Access 服务重新判定。
   * - Account、会话和发送者共同组成限频键，群成员之间以及不同 Account 之间互不占用额度。
   * - 发送前占用一分钟窗口，合并并发请求；发送失败仍保留窗口，避免平台故障时反复重试。
   */
  protected async sendAccessText(params: {
    /** 平台原始会话 ID，用于发送及隔离会话限频。 */
    chatId: string;
    /** 直接回复的配对或访问提示。 */
    text: string;
    /** 当前被阻止的发送者 ID，不代表整个群的授权状态。 */
    user_id: string;
    /** 平台会话类型，交给平台发送适配器决定消息行为。 */
    chatType?: string;
    /** 群聊来源消息 ID；传入时以回复方式发送提示。 */
    message_id?: string;
    /** Telegram topic ID，确保反馈留在来源话题。 */
    messageThreadId?: number;
    /** 区分显式请求的群关联码和普通准入提示的限频窗口。 */
    group_link?: boolean;
  }): Promise<void> {
    const notice_key = JSON.stringify([
      this.connector_context.account_id,
      params.chatId,
      params.user_id,
      params.group_link === true,
    ]);
    const current_time = Date.now();
    const last_sent_at = this.access_notice_sent_at.get(notice_key);
    if (last_sent_at !== undefined && current_time - last_sent_at < 60_000) return;

    // 只回收过期窗口，不清空仍有效的窗口，避免大量身份轮换重置已有用户的限频。
    if (this.access_notice_sent_at.size >= 1_000) {
      for (const [key, sent_at] of this.access_notice_sent_at) {
        if (current_time - sent_at >= 60_000) this.access_notice_sent_at.delete(key);
      }
      if (this.access_notice_sent_at.size >= 1_000) return;
    }
    this.access_notice_sent_at.set(notice_key, current_time);
    await this.sendTextToPlatform({
      chatId: params.chatId,
      text: params.text,
      ...(params.message_id ? { message_id: params.message_id, reply_to_message: true } : {}),
      ...(typeof params.chatType === "string" ? { chatType: params.chatType } : {}),
      ...(typeof params.messageThreadId === "number"
        ? { messageThreadId: params.messageThreadId }
        : {}),
    });
  }

  /**
   * 执行入站 Messenger Access 判定。
   */
  protected async evaluateIncomingAccess(
    params: IncomingMessengerAccessParams,
  ): Promise<IncomingMessengerAccessResult> {
    return await this.connector_context.evaluate_access(params);
  }

  /**
   * 生成 Messenger Access 拒绝提示文案。
   */
  protected buildAccessBlockedText(params: {
    result: IncomingMessengerAccessResult;
  }): string {
    const { result } = params;
    if (result.reason === "identity_missing") return "无法识别发送者，请检查账号配置。";
    if (result.reason === "groups_disabled") return "此 Bot 未开启群聊。";
    if (result.pairing_code && result.scope === "direct") {
      return `配对码：${this.format_access_code(result.pairing_code)}（10 分钟内有效）\n在 Desktop 打开此 Bot 的「访问权限」，输入配对码绑定本人。绑定后请重新发送消息。`;
    }
    if (result.reason === "pairing") {
      if (result.scope === "group") {
        if (result.group_reference) return `群关联码：${result.group_reference}（10 分钟内有效），仅用于在 Desktop 关联本次发言的成员。`;
        if (result.is_owner) return "已识别本人。";
        return "请在 Desktop 查看此 Bot 的访问权限。";
      }
      if (result.is_owner) return "你已绑定此 Bot，可以直接聊天。";
      return `此 Bot 已绑定本人。你的用户 ID：${this.format_access_code(result.subject_id || "")}`;
    }
    return result.scope === "direct" && result.subject_id
      ? `你暂时无法使用此 Bot。你的用户 ID：${this.format_access_code(result.subject_id)}`
      : "你暂时无法使用此 Bot。";
  }

  /**
   * 是否在 `sendToolText` 成功后自动写入 outbound chat history。
   *
   * 关键点（中文）
   * - 默认开启，覆盖未自行写 outbound history 的渠道。
   * - 已有独立 outbound 落盘逻辑的渠道（如 Telegram）应覆写为 false，避免重复记录。
   */
  protected shouldAppendOutboundHistoryOnSend(): boolean {
    return true;
  }

  /**
   * 供工具层调用的文本发送统一入口。
   *
   * 设计点（中文）
   * - 空 chatId 视为参数错误。
   * - 空文本视为幂等 no-op（返回 success）。
   * - 平台异常收敛为 `{ success: false, error }`，避免抛出破坏工具协议。
   */
  async sendToolText(
    params: ChannelSendTextParams,
  ): Promise<{ success: boolean; error?: string }> {
    const chatId = String(params.chatId || "").trim();
    const text = String(params.text ?? "");
    if (!chatId) return { success: false, error: "Missing chatId" };
    if (!text.trim()) return { success: true };

    try {
      const normalized: ChannelSendTextParams = { ...params, chatId, text };
      await this.sendTextToPlatform(normalized);
      return { success: true };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }

  /** 结构化主动发送入口；平台输入错误和发送异常均作为明确失败返回。 */
  public async sendToolContent(
    params: MessengerChannelContentParams,
  ): Promise<{
    /** 整批内容是否已获平台确认。 */
    success: boolean;
    /** 平台返回的单条消息标识，多条或无标识时省略。 */
    external_message_id?: string;
    /** 校验或平台错误原因。 */
    error?: string;
  }> {
    const chat_id = String(params.chatId ?? "").trim();
    if (!chat_id) return { success: false, error: "Missing chatId" };
    if (!Array.isArray(params.content) || params.content.length === 0) {
      return { success: false, error: "Messenger content must contain at least one block" };
    }
    try {
      const external_message_id = await this.sendContentToPlatform({ ...params, chatId: chat_id });
      return { success: true, ...(external_message_id ? { external_message_id } : {}) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * 供工具层调用的动作发送入口（如 typing）。
   *
   * 设计点（中文）
   * - action 可选，缺失时按 no-op 处理。
   * - 若平台未实现 sendActionToPlatform，返回明确 not supported。
   */
  async sendToolAction(
    params: MessengerDispatchSendActionParams,
  ): Promise<{ success: boolean; error?: string }> {
    const chatId = String(params.chatId || "").trim();
    if (!chatId) return { success: false, error: "Missing chatId" };

    const action = params.action;
    if (!action) return { success: true };

    const send = this.sendActionToPlatform;
    if (typeof send !== "function") {
      return { success: false, error: "sendAction not supported" };
    }

    try {
      await send.call(this, {
        chatId,
        action,
        messageThreadId: params.messageThreadId,
        chatType: params.chatType,
        message_id: params.message_id,
        reactionEmoji: params.reactionEmoji,
        reactionIsBig: params.reactionIsBig,
      });
      return { success: true };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }

  /**
   * 清理某个 session_id 对应的 agent 会话状态。
   *
   * 说明（中文）
   * - 只清理 runtime / context 层状态，不直接删历史文件。
   * - 常用于用户触发“重置对话”类命令。
   */
  clearChat(session_id: string): void {
    const key = String(session_id || "").trim();
    if (!key) return;
    this.logger.info(`Cleared chat: ${key}`);
  }

  /**
   * 按渠道目标清理会话（映射到内部 session_id）。
   */
  protected async clearMessengerByTarget(params: ChannelMessengerKeyParams): Promise<void> {
    const chatId = String(params.chatId || "").trim();
    if (!chatId) return;
    await this.connector_context.clear_conversation({
      chat_id: chatId,
      ...(params.chatType ? { chat_type: params.chatType } : {}),
      ...(typeof params.messageThreadId === "number"
        ? { thread_id: String(params.messageThreadId) }
        : {}),
    });
  }

  /**
   * 入站消息写入队列（审计用途，不触发执行）。
   */
  protected async enqueueAuditMessage(params: {
    chatId: string;
    message_id?: string;
    user_id?: string;
    text: string;
    meta?: ChannelUserMessageMeta;
  }): Promise<void> {
    await this.connector_context.record_audit({
      chat_id: params.chatId,
      text: params.text,
      ...(typeof params.message_id === "string" ? { message_id: params.message_id } : {}),
      ...(typeof params.user_id === "string" ? { user_id: params.user_id } : {}),
      ...(params.meta ? { meta: params.meta } : {}),
    });
  }

  /**
   * 将消息送入会话调度器队列。
   *
   * 返回值语义（中文）
   * - chat_key: lane 归属键（同 key 串行）。
   * - position: 当前 lane 中排队位置（便于日志与观测）。
   */
  protected async enqueueMessage(
    msg: IncomingMessengerMessage,
  ): Promise<{ chat_key: string; position: number }> {
    return await this.connector_context.receive_message(msg);
  }
}
