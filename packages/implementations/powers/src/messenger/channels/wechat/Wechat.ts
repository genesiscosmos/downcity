/**
 * 个人微信 iLink 私聊 Connector。平台批次串行处理，游标在可靠接收后推进。
 * 账号停止取消长轮询与发送；认证失效明确要求重登，网络失败交给账号生命周期退避。
 */
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { BaseMessengerChannel, type ChannelMessengerKeyParams, type ChannelSendTextParams } from "../BaseMessengerChannel.js";
import type { MessengerConnector, MessengerConnectorContext, MessengerConnectorStatus } from "../../types/MessengerConnector.js";
import type { WechatAccountConfig } from "../../types/MessengerAccount.js";
import type { MessengerChannelContentParams } from "../../types/MessengerContent.js";
import type { MessengerInteractionMessage } from "../../types/MessengerInteraction.js";
import type { MessengerChannelTestResult } from "../../types/ChannelStatus.js";
import { preflight_messenger_content } from "../ContentPreflight.js";
import { prepare_wechat_items, receive_wechat_files } from "./WechatMedia.js";
import { WechatApiError, wechat_request } from "./WechatApi.js";
import { WechatState } from "./WechatState.js";

/** 已规范化的入站消息，原始媒体引用仅在当前批次有效。 */
interface WechatInbound {
  /** 字符串消息 ID，禁止经过浮点数转换。 */
  message_id: string;
  /** 平台认证的对端身份，也是私聊地址。 */
  peer_id: string;
  /** 当前批次的回复令牌，只写私有状态。 */
  context_token?: string;
  /** 来自 text_item 的原始文本。 */
  text: string;
  /** 待准入后处理的非文本块，禁止写入队列。 */
  attachments: Record<string, unknown>[];
  /** 平台引用的消息 ID，可用于公开文本问答。 */
  reply_id?: string;
  /** 可用的平台消息时间。 */
  received_at?: string;
}

/** 微信私聊通道，实例仅属于一个 Account 生命周期。 */
export class WechatChannel extends BaseMessengerChannel implements MessengerConnector {
  /** 私有文件包含游标和按对端隔离的令牌。 */
  private readonly state: WechatState;
  /** 同时取消当前轮询、延迟与所有外发 HTTP。 */
  private readonly controller = new AbortController();
  /** 全部接收工作在 stop 返回前收口。 */
  private polling?: Promise<void>;
  /** 并行发送也在 stop 时等待，不留下迟到状态写入。 */
  private readonly sends = new Set<Promise<string>>();
  /** 对 Desktop 的非敏感状态。 */
  private status: MessengerConnectorStatus = { running: false, linkState: "disconnected", statusText: "未连接", detail: {} };
  /** 认证失败后持久于实例，直到用户重新登录/显式重连。 */
  private login_required = false;

  constructor(private readonly account: WechatAccountConfig, context: MessengerConnectorContext) {
    super({ channel: "wechat", context });
    this.state = new WechatState(context.storage_path);
  }

  /** 后台握手，首个成功轮询才标记连接成功。 */
  async start(): Promise<void> {
    if (this.controller.signal.aborted) throw new Error("微信连接已停止");
    if (this.polling) return;
    this.status = { running: true, linkState: "connecting", statusText: "连接中", detail: {} };
    this.polling = this.poll();
  }

  /** 同步撤销运行资格，中断后等待已进入 Runtime 的可靠接收完成。 */
  async stop(): Promise<void> {
    this.controller.abort();
    this.status = { running: false, linkState: "disconnected", statusText: "已停止", detail: {} };
    await Promise.allSettled([this.polling, ...this.sends]);
  }

  /** 测试使用无游标副作用的 getconfig，不与接收轮询争抢更新。 */
  async testConnection(): Promise<MessengerChannelTestResult> {
    const started_at = Date.now();
    const peer_id = this.account.user_id;
    if (!peer_id) return { channel: "wechat", success: this.status.linkState === "connected", testedAtMs: started_at, message: this.status.statusText };
    try {
      await this.request("getconfig", { ilink_user_id: peer_id, context_token: this.state.context(peer_id) });
      return { channel: "wechat", success: true, testedAtMs: started_at, latencyMs: Date.now() - started_at, message: "微信接口可用" };
    } catch (error) {
      return { channel: "wechat", success: false, testedAtMs: started_at, message: safe_error(error) };
    }
  }

  /** 只投影连接状态与明确的重登标识。 */
  getExecutorStatus(): MessengerConnectorStatus { return { ...this.status, detail: { login_required: this.login_required } }; }

  /** 复用平台引用回答公开文本问题；不接受按钮和审批数据。已有消息无法编辑。 */
  async send_interaction(input: MessengerInteractionMessage): Promise<string> {
    if (input.thread_id || input.buttons.length) throw new Error("微信仅支持公开文本问答，请在宿主处理此请求");
    if (input.message_id) return input.message_id;
    const message_id = await this.send_text(input.chat_id, input.text);
    if (!message_id) throw new Error("微信未返回问题消息 ID，请在宿主回答");
    return message_id;
  }

  /** 账号内私聊键，无群聊和 Topic。 */
  protected getMessengerKey(params: ChannelMessengerKeyParams): string { return `wechat:${params.chatId}`; }

  /** 普通文本统一经过私有上下文发送出口。 */
  protected async sendTextToPlatform(params: ChannelSendTextParams): Promise<void> {
    if (params.messageThreadId || (params.chatType && !["private", "direct"].includes(params.chatType))) throw new Error("微信只支持私聊");
    await this.send_text(params.chatId, params.text);
  }

  /** 消息与附件共用私聊校验、取消信号和发送回执。 */
  protected async sendContentToPlatform(params: MessengerChannelContentParams): Promise<string | undefined> {
    if (params.chatType && !["private", "direct"].includes(params.chatType)) throw new Error("微信只支持私聊");
    return (await this.send_blocks(params)) || undefined;
  }

  private send_text(peer_id: string, text: string): Promise<string> {
    return this.send_blocks({ chatId: peer_id, content: [{ type: "text", text }], attachment_roots: [] });
  }

  /** 整批预检和上传完成后再按顺序发送。平台部分确认时明确提示，避免重放。 */
  private send_blocks(params: MessengerChannelContentParams): Promise<string> {
    const operation = (async () => {
      const signal = this.controller.signal;
      signal.throwIfAborted();
      if (this.login_required) throw new Error("微信登录已失效，请重新扫码登录");
      const peer_id = params.chatId;
      if (!this.state.context(peer_id)) throw new Error("没有该微信私聊的回复上下文，请先从微信发送消息");
      const blocks = await preflight_messenger_content(params, "wechat");
      const items = await prepare_wechat_items(blocks, peer_id, signal, body => this.request("getuploadurl", body));
      let message_id = "";
      for (const [index, item] of items.entries()) {
        signal.throwIfAborted();
        try {
          const response = await this.request("sendmessage", { msg: {
            from_user_id: "", to_user_id: peer_id, client_id: `downcity_${randomUUID()}`,
            message_type: 2, message_state: 2, context_token: this.state.context(peer_id), item_list: [item],
          } });
          message_id = string_id(response.message_id);
        } catch (error) {
          if (index) throw new Error(`微信已确认前 ${index} 条，第 ${index + 1} 条未确认，请核对后再发送`);
          throw error;
        }
      }
      return items.length === 1 ? message_id : "";
    })();
    this.sends.add(operation);
    void operation.then(() => this.sends.delete(operation), () => this.sends.delete(operation));
    return operation;
  }

  /** 只使用当前账号凭据；认证失败会终止接收并阻止后台无限重连。 */
  private async request(endpoint: string, body: Record<string, unknown>, timeout_ms?: number): Promise<Record<string, unknown>> {
    try {
      return await wechat_request({ base_url: this.account.base_url, token: this.account.bot_token,
        endpoint: `ilink/bot/${endpoint}`, body, signal: this.controller.signal, timeout_ms });
    } catch (error) {
      if (error instanceof WechatApiError && error.login_required && !this.controller.signal.aborted) {
        this.login_required = true;
        this.controller.abort();
        this.status = { running: false, linkState: "error", statusText: "需要重新登录", link_error: error.message, detail: {} };
      }
      throw error;
    }
  }

  /** 长轮询不吞掉可靠接收失败；失败时保留原游标，重新连接后由 Inbox 去重。 */
  private async poll(): Promise<void> {
    const signal = this.controller.signal;
    try {
      while (!signal.aborted && !this.login_required) {
        let batch: Record<string, unknown>;
        try { batch = await this.request("getupdates", { get_updates_buf: this.state.cursor }, 35_000); }
        catch (error) {
          if (error instanceof WechatApiError && error.timed_out && !signal.aborted && !this.login_required) continue;
          throw error;
        }
        signal.throwIfAborted();
        if (this.login_required) return;
        if (batch.msgs !== undefined && !Array.isArray(batch.msgs)) throw new Error("微信更新批次格式无效");
        this.status = { running: true, linkState: "connected", statusText: "已连接", detail: {} };
        for (const raw of (batch.msgs ?? []) as unknown[]) {
          signal.throwIfAborted();
          await this.receive(raw);
          signal.throwIfAborted();
        }
        if (typeof batch.get_updates_buf === "string") this.state.save_cursor(batch.get_updates_buf);
        // 空批次也让出事件循环，防止异常服务端立即响应形成忙轮询。
        await delay(250, undefined, { signal });
      }
    } catch (error) {
      if (!signal.aborted) this.status = { running: false, linkState: "error", statusText: "连接失败", link_error: safe_error(error), detail: {} };
    }
  }

  /** 身份与准入先于引用处理及 Agent 调度；只有纯文本可回答交互，媒体在准入后下载。 */
  private async receive(raw: unknown): Promise<void> {
    const signal = this.controller.signal;
    const message = normalize_inbound(raw, this.account.bot_id);
    if (!message || this.state.is_handled(message.peer_id, message.message_id)) return;
    if (message.context_token) this.state.save_context(message.peer_id, message.context_token);
    const access = await this.evaluateIncomingAccess({ pairing: !message.attachments.length && message.text.trim() === "/pair", chatId: message.peer_id, chatType: "private", user_id: message.peer_id });
    signal.throwIfAborted();
    if (!access.allowed) {
      // 准入结论已持久化；提示失败不能让拒绝消息阻塞整个轮询批次。
      this.state.mark_handled(message.peer_id, message.message_id);
      await this.sendAccessText({ chatId: message.peer_id, chatType: "private", user_id: message.peer_id,
        text: this.buildAccessBlockedText({ result: access }) }).catch(() => undefined);
      return;
    }
    if (message.reply_id && message.text && !message.attachments.length) {
      const response = await this.connector_context.receive_interaction({ chat_id: message.peer_id, chat_type: "private",
        user_id: message.peer_id, message_id: message.reply_id, event_id: message.message_id, text: message.text });
      signal.throwIfAborted();
      if (response.handled) {
        this.state.mark_handled(message.peer_id, message.message_id);
        if (response.text) await this.send_text(message.peer_id, response.text).catch(() => undefined);
        return;
      }
    }
    const { files, notes, failed } = await receive_wechat_files(message.attachments, this.dataPath, signal);
    const body = [message.text, ...notes].filter(Boolean).join("\n");
    if (body.trim() || files.length) {
      const text = [body || "[微信附件]", failed ? "[部分微信内容未读取]" : ""].filter(Boolean).join("\n");
      await this.enqueueMessage({ is_owner: access.is_owner, chatId: message.peer_id, chatType: "private", message_id: message.message_id,
        user_id: message.peer_id, text, receivedAt: message.received_at, ...(files.length ? { files } : {}) });
    } else if (failed) {
      await this.enqueueAuditMessage({ chatId: message.peer_id, message_id: message.message_id, user_id: message.peer_id,
        text: "微信附件未能读取" });
    }
    signal.throwIfAborted();
    if (message.attachments.length) this.state.mark_handled(message.peer_id, message.message_id);
    if (failed) {
      await this.send_text(message.peer_id, "有内容未能读取，请检查格式或分开发送。每条消息最多 10 个附件，合计不超过 8 MiB。")
        .catch(() => { this.logger.warn("微信附件提示未获投递确认"); });
    }
  }
}

/** 拒绝群聊、Bot 回显和不完整身份；有效私聊的 ID 必须无损。 */
function normalize_inbound(raw: unknown, bot_id: string): WechatInbound | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("微信入站消息格式无效");
  const source = raw as Record<string, unknown>;
  if (source.message_type !== 1 || source.group_id) return undefined;
  const peer_id = typeof source.from_user_id === "string" ? source.from_user_id.trim() : "";
  const message_id = string_id(source.message_id);
  if (!peer_id || !message_id || (source.to_user_id && source.to_user_id !== bot_id)) throw new Error("微信入站消息身份或 ID 无效");
  if (!Array.isArray(source.item_list)) throw new Error("微信入站内容格式无效");
  const items = source.item_list.map((item) => item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {});
  const texts = items.filter((item) => item.type === 1).map((item) => {
    const text_item = item.text_item as { /** 平台文本，仅作为用户数据。 */ text?: unknown } | undefined;
    return typeof text_item?.text === "string" ? text_item.text : "";
  });
  const ref = items.map((item) => item.ref_msg as { /** 引用服务端 ID，不从显示文本猜测。 */ svr_id?: unknown } | undefined).find((item) => item?.svr_id);
  const received_at = typeof source.create_time_ms === "number" && Number.isFinite(source.create_time_ms)
    && source.create_time_ms > 0 && source.create_time_ms < 8.64e15 ? new Date(source.create_time_ms).toISOString() : undefined;
  const attachments = items.filter(item => item.type !== 1 || typeof (item.text_item as Record<string, unknown> | undefined)?.text !== "string");
  return { message_id, peer_id, text: texts.join("\n"), attachments,
    ...(typeof source.context_token === "string" && source.context_token ? { context_token: source.context_token } : {}),
    ...(ref ? { reply_id: string_id(ref.svr_id) } : {}), received_at };
}

/** 数字只接受安全整数；大整数已由 API JSON 边界转为字符串。 */
function string_id(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
}

/** 不暴露平台响应、上下文与认证令牌；本模块内部错误只有固定文本。 */
function safe_error(error: unknown): string {
  return error instanceof WechatApiError ? error.message : "微信连接或消息处理失败，请检查网络和账号私有存储后重连";
}
