/** QQ 官方 Bot Connector：私聊及明确群 @ 通过授权后入队，普通发言先观察，按账号设置判断是否参与。 */
import type { BlockDowntown } from "@downcity/city/block";
import { BaseMessengerChannel, type ChannelMessengerKeyParams, type ChannelSendActionParams, type ChannelSendTextParams } from "../BaseMessengerChannel.js";
import { preflight_messenger_content } from "../ContentPreflight.js";
import type { MessengerConnector, MessengerConnectorContext } from "../../types/MessengerConnector.js";
import type { MessengerChannelTestResult } from "../../types/ChannelStatus.js";
import type { MessengerChannelContentParams } from "../../types/MessengerContent.js";
import type { QqAccountConfig } from "../../types/MessengerAccount.js";
import { QqApi } from "./QqApi.js";
import { release_inbound_files } from "../../runtime/InboundFiles.js";
import { can_message, type MessengerAccessSnapshot } from "../../types/MessengerAccess.js";
import { GroupParticipation, type GroupParticipationHost } from "../../runtime/GroupParticipation.js";
import { QqGroupContext } from "./QqGroupContext.js";
import { QqGateway, type QqMessageEvent } from "./QqGateway.js";
import { parse_qq_message, receive_qq_files, type QqInboundMessage } from "./QqInbound.js";
import { qq_target, validate_qq_content } from "./QqTarget.js";

/** 每个账号拥有独立的票据、网络生命周期和网关。 */
export class QqChannel extends BaseMessengerChannel implements MessengerConnector {
  private readonly controller = new AbortController();
  private readonly api: QqApi;
  private readonly gateway: QqGateway;
  private group_context?: QqGroupContext;
  private participation?: GroupParticipation;

  constructor(account: QqAccountConfig, context: MessengerConnectorContext, private policy: MessengerAccessSnapshot,
    private readonly participation_host: GroupParticipationHost,
    private readonly models?: BlockDowntown["ai"]) {
    super({ channel: "qq", context });
    this.configure_groups(policy);
    this.api = new QqApi(account, this.controller.signal);
    this.gateway = new QqGateway({
      token: () => this.api.token(), gateway: () => this.api.gateway(),
      receive: (event, data) => this.receive(event, data),
      reset_group: chat_id => this.reset_group(chat_id),
    });
  }

  start() { return this.gateway.start(); }
  async stop() {
    this.controller.abort();
    this.configure_groups({ ...this.policy, group_mode: "disabled" });
    await this.gateway.stop();
  }

  /** 群聊边界变化时同时撤销待判断消息和未使用的背景。 */
  reset_group(chat_id: string): void {
    this.group_context?.reset(chat_id);
    this.participation?.reset(chat_id);
  }

  /** 群聊权限变更即丢弃先前背景；谁能唤起仍由当前消息的准入结果决定。 */
  configure_groups(policy: MessengerAccessSnapshot): void {
    this.policy = policy;
    this.group_context?.reset();
    this.participation?.reset();
    this.group_context = policy.group_mode !== "disabled" ? new QqGroupContext() : undefined;
    this.participation = this.group_context && policy.group_decision && this.models
      ? new GroupParticipation(this.models, policy.group_decision, this.participation_host) : undefined;
  }

  /** 群主在 QQ 设置的主动发送权限，独立于本地的群消息接收策略。 */
  group_proactive_allowed(chat_id: string): Promise<boolean> {
    return this.api.group_proactive_allowed(chat_id);
  }

  getExecutorStatus() { return this.gateway.getExecutorStatus(); }
  protected getMessengerKey(params: ChannelMessengerKeyParams) { return `qq:${params.chatId}`; }

  /** 只验证凭据和网关发现，不额外启动一个事件订阅。 */
  async testConnection(): Promise<MessengerChannelTestResult> {
    const testedAtMs = Date.now();
    try {
      await this.api.gateway();
      return { channel: "qq", testedAtMs, latencyMs: Date.now() - testedAtMs, success: true, message: "QQ Bot gateway available" };
    } catch (error) {
      return { channel: "qq", testedAtMs, success: false, message: error instanceof Error ? error.message : "QQ Bot connection failed" };
    }
  }

  private async receive(event: QqMessageEvent, data: unknown) {
    const message = parse_qq_message(event, data);
    if (!message) return;
    if (!message.observe) return this.accept(message);
    const { route } = message;
    const summary = this.group_context?.observe(message);
    if (!summary || !this.participation) return;
    const eligible = !message.mention_all && can_message(this.policy, "group", route.user_id);
    this.participation.observe(route.chatId, route.username || "member", summary, this.policy.owner_id === route.user_id,
      eligible ? signal => this.accept(message, signal) : undefined);
  }

  /** 主动参与与明确提及共用正式准入、附件上限与可靠入队；自动路径不发送拒绝提示。 */
  private async accept(message: QqInboundMessage, decision_signal?: AbortSignal) {
    const { route, text, attachments, quote } = message;
    const group = route.chatType === "group";
    const context = group ? this.group_context : undefined;
    if (context?.delivered(message) || (message.observe && !context?.pending(message))) return;
    const result = await this.evaluateIncomingAccess({ ...route, pairing: text === "/pair" });
    this.controller.signal.throwIfAborted();
    if (decision_signal?.aborted || (group && context !== this.group_context)) return;
    if (!result.allowed) {
      if (message.observe) return;
      await this.sendAccessText({ ...route, text: this.buildAccessBlockedText({ result }) });
      return;
    }
    if (group && !message.observe) this.participation?.mentioned(route.chatId, route.username || "member", text);
    const signal = decision_signal ? AbortSignal.any([decision_signal, this.controller.signal]) : this.controller.signal;
    const { files, notes, quoted_files, quote_notes } = await receive_qq_files(
      attachments, this.dataPath, signal, this.models, quote?.attachments ?? [],
    );
    // 媒体下载期间可能关闭或重设群权限，不再投递前一个窗口的请求。
    const stale = message.observe && (!context?.pending(message) || this.participation_host.status(route.chatId) !== "ready");
    if (group && (context !== this.group_context || signal.aborted || stale)) {
      await release_inbound_files(this.dataPath, files);
      return;
    }
    const body = [text, ...notes].filter(Boolean).join("\n");
    if (!body && !files.length && !quote && !message.reference) {
      if (!message.observe) await this.sendTextToPlatform({ ...route, text: "请发送文字、图片、文件或语音。" });
      return;
    }
    const group_context = context?.render(message, quoted_files, quote_notes);
    await this.enqueueMessage({
      ...route, is_owner: result.is_owner, text: body || (quote || message.reference ? "[引用消息]" : "[QQ 附件]"),
      ...(group_context ? { group_context } : {}), ...(files.length ? { files } : {}),
    });
    if (context && context === this.group_context) context.commit(message);
  }

  async send_interaction(): Promise<string> { throw new Error("QQ interactions require the original host Session"); }

  protected async sendActionToPlatform(params: ChannelSendActionParams) {
    if (params.action !== "typing" || !params.chatId.startsWith("c2c:") || !params.message_id) return;
    await this.api.send(qq_target(params.chatId), { msg_type: 6, input_notify: { input_type: 1, input_second: 60 } }, params.message_id);
  }

  protected async sendTextToPlatform(params: ChannelSendTextParams) {
    const target = qq_target(params.chatId);
    // 按码点分段，避免在代理对中间切开表情。不要把过期的被动回复改成主动推送。
    const chars = Array.from(params.text);
    for (let offset = 0; offset < chars.length; offset += 2000) {
      const content = chars.slice(offset, offset + 2000).join("");
      if (content.trim()) await this.api.send(target, { msg_type: 0, content }, params.message_id);
    }
  }

  protected async sendContentToPlatform(params: MessengerChannelContentParams) {
    validate_qq_content(params.chatId, params.content);
    const blocks = await preflight_messenger_content(params, "qq");
    const target = qq_target(params.chatId);
    const participation = params.chatId.startsWith("group:") ? this.participation : undefined;
    for (const block of blocks) {
      if (block.type === "text") {
        await this.sendTextToPlatform({ ...params, text: block.text });
        if (participation === this.participation) participation?.replied(params.chatId, block.text);
        continue;
      }
      const file_info = await this.api.upload(target, block.source, block.type === "image");
      await this.api.send(target, { msg_type: 7, media: { file_info } }, params.message_id);
      if (block.caption?.trim()) await this.sendTextToPlatform({ ...params, text: block.caption });
    }
  }
}
