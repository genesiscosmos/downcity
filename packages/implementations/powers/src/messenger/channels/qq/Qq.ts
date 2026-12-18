/** QQ 官方 Bot Connector：网关只订阅私聊和群 @，授权后才下载附件并提交到可靠 Inbox。 */
import type { PowerTown } from "@downcity/city/power";
import { BaseMessengerChannel, type ChannelMessengerKeyParams, type ChannelSendActionParams, type ChannelSendTextParams } from "../BaseMessengerChannel.js";
import { preflight_messenger_content } from "../ContentPreflight.js";
import type { MessengerConnector, MessengerConnectorContext } from "../../types/MessengerConnector.js";
import type { MessengerChannelTestResult } from "../../types/ChannelStatus.js";
import type { MessengerChannelContentParams } from "../../types/MessengerContent.js";
import type { QqAccountConfig } from "../../types/MessengerAccount.js";
import { QqApi } from "./QqApi.js";
import { QqGateway } from "./QqGateway.js";
import { parse_qq_message, receive_qq_files } from "./QqInbound.js";
import { qq_target, validate_qq_content } from "./QqTarget.js";

/** 每个账号拥有独立的票据、网络生命周期和网关。 */
export class QqChannel extends BaseMessengerChannel implements MessengerConnector {
  private readonly controller = new AbortController();
  private readonly api: QqApi;
  private readonly gateway: QqGateway;

  constructor(account: QqAccountConfig, context: MessengerConnectorContext, private readonly models?: PowerTown["models"]) {
    super({ channel: "qq", context });
    this.api = new QqApi(account, this.controller.signal);
    this.gateway = new QqGateway({
      token: () => this.api.token(), gateway: () => this.api.gateway(),
      receive: (event, data) => this.receive(event === "GROUP_AT_MESSAGE_CREATE", data),
    });
  }

  start() { return this.gateway.start(); }
  async stop() { this.controller.abort(); await this.gateway.stop(); }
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

  private async receive(group: boolean, data: unknown) {
    const message = parse_qq_message(group, data);
    if (!message) return;
    const { attachments, text, ...route } = message;
    const result = await this.evaluateIncomingAccess({ ...route, pairing: text.trim() === "/pair" });
    this.controller.signal.throwIfAborted();
    if (!result.allowed) {
      await this.sendAccessText({ ...route, group_link: Boolean(result.group_reference), text: this.buildAccessBlockedText({ result }) });
      return;
    }
    const { files, notes } = await receive_qq_files(attachments, this.dataPath, this.controller.signal, this.models);
    const body = [text, ...notes].filter(Boolean).join("\n");
    if (!body && !files.length) {
      await this.sendTextToPlatform({ ...route, text: "请发送文字、图片、文件或语音。" });
      return;
    }
    await this.enqueueMessage({ ...route, is_owner: result.is_owner, text: body || "[QQ 附件]", ...(files.length ? { files } : {}) });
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
    for (const block of blocks) {
      if (block.type === "text") {
        await this.sendTextToPlatform({ ...params, text: block.text });
        continue;
      }
      const file_info = await this.api.upload(target, block.source, block.type === "image");
      await this.api.send(target, { msg_type: 7, media: { file_info } }, params.message_id);
      if (block.caption?.trim()) await this.sendTextToPlatform({ ...params, text: block.caption });
    }
  }
}
