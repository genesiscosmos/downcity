/** Telegram Bot API 传输：规范化请求、附件和短生命周期聊天动作。 */
import path from "path";
import fs from "fs-extra";
import type { PowerLogger } from "@downcity/city/power";
import { outbound_http_fetch } from "@downcity/city/http";
import {
  guessMimeType,
  splitTelegramMessage,
  type TelegramApiResponse,
  type TelegramAttachmentType,
} from "./Shared.js";
import type { MessengerChannelContentParams } from "@/messenger/types/MessengerContent.js";
import { preflight_messenger_content } from "../ContentPreflight.js";
import { parseTelegramMessageId } from "./TelegramInbound.js";

const TELEGRAM_SEND_MAX_ATTEMPTS = 3;
const TELEGRAM_SEND_RETRY_DELAYS_MS = [1_000, 3_000];
/** 普通 Bot API 请求的整体超时。 */
const TELEGRAM_REQUEST_TIMEOUT_MS = 30_000;
/** 附件上传与文件下载的整体超时。 */
const TELEGRAM_TRANSFER_TIMEOUT_MS = 5 * 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Telegram API 客户端。
 *
 * 关键职责（中文）
 * - 统一封装 Bot API 的 JSON/FormData 调用
 * - 下载入站附件并落到本地缓存目录
 * - 处理文本/附件发送细节，避免 bot.ts 过重
 *
 * Telegram API client utilities for the Telegram adapter.
 *
 * This module centralizes:
 * - JSON & multipart/form-data requests to Telegram Bot API
 * - file downloads (attachments coming from Telegram)
 * - outbound message + attachment sending
 *
 * Keeping these concerns out of `bot.ts` helps enforce the repo guideline of
 * ≤ 800–1000 lines per module and makes the adapter easier to maintain.
 */
export class TelegramApiClient {
  private readonly botToken: string;
  private readonly dataPath: string;
  private readonly logger: PowerLogger;

  constructor(opts: {
    botToken: string;
    project_root: string;
    data_path: string;
    logger: PowerLogger;
  }) {
    this.botToken = opts.botToken;
    this.dataPath = opts.data_path;
    this.logger = opts.logger;
  }

  /**
   * 发送 JSON 请求并执行统一错误归一化。
   *
   * 说明（中文）
   * - HTTP 非 2xx 和 `ok=false` 均抛错
   * - 错误消息尽量携带平台 description，便于定位
   */
  async requestJson<T>(
    method: string,
    data: Record<string, unknown>,
    options?: {
      /** 本次请求的整体超时；长轮询等场景需要显式放宽。 */
      timeout_ms?: number;
    },
  ): Promise<T> {
    const url = `https://api.telegram.org/bot${this.botToken}/${method}`;
    const response = await outbound_http_fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      timeout_ms: options?.timeout_ms ?? TELEGRAM_REQUEST_TIMEOUT_MS,
    });

    const payload = (await response.json()) as TelegramApiResponse<T>;

    if (!response.ok) {
      const details = payload?.description ? `: ${payload.description}` : "";
      throw new Error(`Telegram API HTTP ${response.status}${details}`);
    }

    if (!payload?.ok) {
      const code = payload?.error_code ? ` ${payload.error_code}` : "";
      const desc = payload?.description ? `: ${payload.description}` : "";
      throw new Error(`Telegram API error${code}${desc}`);
    }

    return payload.result as T;
  }

  /**
   * 发送 multipart/form-data 请求。
   *
   * 说明（中文）
   * - 主要用于上传附件（photo/document/audio/video 等）
   * - 与 requestJson 采用同一套错误归一化策略
   */
  async requestForm<T>(method: string, form: FormData): Promise<T> {
    const url = `https://api.telegram.org/bot${this.botToken}/${method}`;
    const response = await outbound_http_fetch(url, {
      method: "POST",
      body: form,
      timeout_ms: TELEGRAM_TRANSFER_TIMEOUT_MS,
    });

    const payload = (await response.json()) as TelegramApiResponse<T>;

    if (!response.ok) {
      const details = payload?.description ? `: ${payload.description}` : "";
      throw new Error(`Telegram API HTTP ${response.status}${details}`);
    }

    if (!payload?.ok) {
      const code = payload?.error_code ? ` ${payload.error_code}` : "";
      const desc = payload?.description ? `: ${payload.description}` : "";
      throw new Error(`Telegram API error${code}${desc}`);
    }

    return payload.result as T;
  }

  /**
   * 发送类 JSON 请求的短重试。
   *
   * 关键点（中文）
   * - 只重试网络抖动 / Telegram 5xx 这类瞬时失败。
   * - 不重试 Telegram 4xx，避免 Markdown 参数错误、权限错误等被重复打扰。
   */
  private async requestSendJson<T>(
    method: string,
    data: Record<string, unknown>,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < TELEGRAM_SEND_MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.requestJson<T>(method, data);
      } catch (error) {
        lastError = error;
        if (
          attempt >= TELEGRAM_SEND_MAX_ATTEMPTS - 1 ||
          !this.isRetryableSendError(error)
        ) {
          throw error;
        }

        const delay_ms =
          TELEGRAM_SEND_RETRY_DELAYS_MS[attempt] ||
          TELEGRAM_SEND_RETRY_DELAYS_MS[
            TELEGRAM_SEND_RETRY_DELAYS_MS.length - 1
          ];
        this.logger.warn("Telegram send failed, retrying", {
          method,
          attempt: attempt + 1,
          retryInMs: delay_ms,
          error: String(error),
        });
        await sleep(delay_ms);
      }
    }

    throw lastError;
  }

  /**
   * 判断发送失败是否适合短重试。
   */
  private isRetryableSendError(error: unknown): boolean {
    const text = String(error || "");
    if (/Telegram API (HTTP|error)\s+4\d\d/i.test(text)) {
      return false;
    }
    return /fetch failed|network|TLS|ECONN|ETIMEDOUT|EAI_AGAIN|UND_ERR|HTTP\s+5\d\d/i.test(
      text,
    );
  }

  /**
   * 下载 Telegram 文件并保存到当前 Agent private runtime directory 数据目录的 `.cache/telegram`。
   *
   * 说明（中文）
   * - 文件名会做安全化处理，避免路径注入
   * - 返回本地绝对路径，供后续工具链消费
   */
  async downloadTelegramFile(
    fileId: string,
    suggestedName?: string,
  ): Promise<string> {
    const file = await this.requestJson<{ file_path?: string }>("getFile", {
      file_id: fileId,
    });
    const filePath = typeof file.file_path === "string" ? file.file_path : "";
    if (!filePath) {
      throw new Error("Telegram getFile returned empty file_path");
    }

    const url = `https://api.telegram.org/file/bot${this.botToken}/${filePath}`;
    const res = await outbound_http_fetch(url, { timeout_ms: TELEGRAM_TRANSFER_TIMEOUT_MS });
    if (!res.ok) {
      throw new Error(`Telegram file download failed: HTTP ${res.status}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const baseFromTelegram = path.basename(filePath);
    const base =
      (suggestedName && path.basename(suggestedName)) ||
      baseFromTelegram ||
      `tg-${fileId}`;
    const safeBase =
      base.replace(/[^\w.\-()@\u4e00-\u9fff]+/g, "_").slice(0, 160) ||
      `tg-${fileId}`;

    const dir = path.join(this.dataPath, ".cache", "telegram");
    await fs.ensureDir(dir);
    const uniq = `${Date.now()}-${fileId.slice(0, 8)}`;
    const outPath = path.join(dir, `${uniq}-${safeBase}`);
    await fs.writeFile(outPath, buf);
    return outPath;
  }

  /** 只发送纯文本；自动拆分长消息，正文中的附件标签不具有特殊含义。 */
  async sendMessage(
    chat_id: string,
    text: string,
    opts?: {
      /** 原始消息所属的 Telegram topic。 */
      messageThreadId?: number;
      /** 要引用的平台消息 ID。 */
      replyToMessageId?: number;
    },
  ): Promise<void> {
    for (const chunk of splitTelegramMessage(text)) {
      if (!chunk.trim()) continue;
      await this.requestSendJson("sendMessage", {
        chat_id,
        text: chunk,
        ...(opts?.messageThreadId ? { message_thread_id: opts.messageThreadId } : {}),
        ...(opts?.replyToMessageId ? { reply_to_message_id: opts.replyToMessageId } : {}),
      });
    }
  }

  /** 先预检整批内容，再按块顺序复用文本与附件发送能力。 */
  async send_content(params: MessengerChannelContentParams): Promise<void> {
    const content = await preflight_messenger_content(params, "telegram");
    const thread_id = params.thread_id?.trim();
    const message_thread_id = params.messageThreadId ?? (thread_id ? Number(thread_id) : undefined);
    if (message_thread_id !== undefined && (!Number.isSafeInteger(message_thread_id) || message_thread_id <= 0)) {
      throw new Error("Telegram thread_id must be a positive safe integer");
    }
    if (thread_id && (Number(thread_id) !== message_thread_id || !/^\d+$/.test(thread_id))) {
      throw new Error("Telegram thread_id conflicts with messageThreadId or is not numeric");
    }
    const reply_to_message_id = params.reply_to_message ? parseTelegramMessageId(params.message_id) : undefined;
    if (params.reply_to_message && !reply_to_message_id) throw new Error("Telegram reply requires a numeric message_id");
    const send_options = { messageThreadId: message_thread_id, replyToMessageId: reply_to_message_id };
    for (const block of content) {
      if (block.type === "text") {
        await this.sendMessage(params.chatId, block.text, send_options);
      } else {
        try {
          await this.sendAttachment(params.chatId, {
            type: block.type === "file" ? "document" : block.type === "image" ? "photo" : block.type,
            pathOrUrl: block.source,
            caption: block.caption,
          }, send_options);
        } catch (error) {
          this.logger.error(`Failed to send ${block.type === "file" ? "document" : block.type} attachment: ${String(error)}`);
          throw error;
        }
      }
    }
  }

  async sendMessageWithInlineKeyboard(
    chatId: string,
    text: string,
    buttons: Array<{ text: string; callback_data: string }>,
    opts?: { messageThreadId?: number },
  ): Promise<void> {
    const message_thread_id =
      typeof opts?.messageThreadId === "number"
        ? opts.messageThreadId
        : undefined;
    try {
      await this.requestSendJson("sendMessage", {
        chat_id: chatId,
        text,
        ...(message_thread_id ? { message_thread_id } : {}),
        reply_markup: {
          inline_keyboard: buttons.map((btn) => [
            { text: btn.text, callback_data: btn.callback_data },
          ]),
        },
      });
    } catch (error) {
      this.logger.error(`Failed to send message: ${String(error)}`);
      // 关键点（中文）：inline keyboard 发送失败也要返回失败状态给调用方。
      throw error;
    }
  }

  /**
   * 发送 Telegram chat action（例如 typing）。
   *
   * 关键点（中文）
   * - Telegram 的 typing 指示器会在数秒后自动消失，因此需要周期性发送
   * - 这里只发送一次；周期与取消由 MessengerTyping 的执行租约控制
   * - 动作采用四秒超时，避免临时状态请求长时间占用发送窗口
   */
  async sendMessengerAction(
    chatId: string,
    action: "typing",
    opts?: { messageThreadId?: number },
  ): Promise<void> {
    const message_thread_id =
      typeof opts?.messageThreadId === "number"
        ? opts.messageThreadId
        : undefined;
    await this.requestJson("sendChatAction", {
      chat_id: chatId,
      action,
      ...(message_thread_id ? { message_thread_id } : {}),
    }, { timeout_ms: 4_000 });
  }

  /**
   * 给指定消息贴表情反应。
   *
   * 关键点（中文）
   * - 当前仅支持 emoji 反应类型（Telegram `type=emoji`）。
   */
  async setMessageReaction(
    chatId: string,
    message_id: number,
    opts?: { emoji?: string; isBig?: boolean },
  ): Promise<void> {
    const emoji =
      typeof opts?.emoji === "string" && opts.emoji.trim()
        ? opts.emoji.trim()
        : "👍";
    await this.requestJson("setMessageReaction", {
      chat_id: chatId,
      message_id: message_id,
      reaction: [{ type: "emoji", emoji }],
      ...(opts?.isBig === true ? { is_big: true } : {}),
    });
  }

  private async sendAttachment(
    chatId: string,
    att: {
      /** 预检后映射的 Telegram 附件类型。 */
      type: TelegramAttachmentType;
      /** 预检后的真实本地路径或远程 URL。 */
      pathOrUrl: string;
      /** 平台附件说明，预检保证不超过限制。 */
      caption?: string;
    },
    opts?: {
      /** 目标 Telegram topic。 */
      messageThreadId?: number;
      /** 引用的平台消息 ID。 */
      replyToMessageId?: number;
    },
  ): Promise<void> {
    const message_thread_id =
      typeof opts?.messageThreadId === "number"
        ? opts.messageThreadId
        : undefined;
    const reply_to_message_id =
      typeof opts?.replyToMessageId === "number" && opts.replyToMessageId > 0
        ? opts.replyToMessageId
        : undefined;
    const caption =
      typeof att.caption === "string" && att.caption.trim()
        ? att.caption
        : undefined;

    const src = att.pathOrUrl.trim();
    // source 已在 send_content 的整批预检中完成允许根目录和真实路径校验。
    const target = { is_url: /^https?:\/\//iu.test(src), path: src };

    // URL mode: send via JSON request
    if (target.is_url) {
      const endpoint = this.resolveAttachmentEndpoint(att.type);
      await this.requestJson(endpoint.method, {
        chat_id: chatId,
        [endpoint.field]: target.path,
        ...(caption ? { caption } : {}),
        ...(message_thread_id ? { message_thread_id } : {}),
        ...(reply_to_message_id ? { reply_to_message_id } : {}),
      });
      return;
    }

    const resolved = target.path;
    if (!(await fs.pathExists(resolved))) {
      throw new Error(`Attachment not found: ${src}`);
    }

    const buf = await fs.readFile(resolved);
    const mime = guessMimeType(resolved);
    const blob = new Blob([buf], mime ? { type: mime } : undefined);
    const form = new FormData();
    form.set("chat_id", chatId);
    if (caption) form.set("caption", caption);
    if (message_thread_id)
      form.set("message_thread_id", String(message_thread_id));
    if (reply_to_message_id)
      form.set("reply_to_message_id", String(reply_to_message_id));

    const endpoint = this.resolveAttachmentEndpoint(att.type);
    form.set(endpoint.field, blob, path.basename(resolved));
    await this.requestForm(endpoint.method, form);
  }

  /**
   * 解析附件类型到 Telegram Bot API 发送端点。
   *
   * 关键点（中文）
   * - 统一映射表，避免 URL 与本地文件两条路径出现行为不一致。
   */
  private resolveAttachmentEndpoint(type: TelegramAttachmentType): {
    method: "sendPhoto" | "sendDocument" | "sendVoice" | "sendAudio" | "sendVideo";
    field: "photo" | "document" | "voice" | "audio" | "video";
  } {
    if (type === "photo") return { method: "sendPhoto", field: "photo" };
    if (type === "voice") return { method: "sendVoice", field: "voice" };
    if (type === "audio") return { method: "sendAudio", field: "audio" };
    if (type === "video") return { method: "sendVideo", field: "video" };
    return { method: "sendDocument", field: "document" };
  }
}
