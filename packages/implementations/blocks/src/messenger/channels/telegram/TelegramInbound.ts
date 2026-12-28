/**
 * TelegramInbound：Telegram 入站辅助逻辑。
 *
 * 关键点（中文）
 * - 只负责消息 ID 解析、chat_key 构造、审计文本、mention 清理、附件保存。
 * - 不承担授权、命令分发、消息入队等主流程职责。
 */

import type { InboundFile } from "../../runtime/InboundFiles.js";
import type { TelegramApiClient } from "./ApiClient.js";
import type { TelegramUpdate } from "./Shared.js";

/**
 * 构建 lane 维度 chat_key。
 */
export function buildTelegramMessengerKey(
  chatId: string,
  messageThreadId?: number,
): string {
  if (
    typeof messageThreadId === "number" &&
    Number.isFinite(messageThreadId) &&
    messageThreadId > 0
  ) {
    return `telegram-chat-${chatId}-topic-${messageThreadId}`;
  }
  return `telegram-chat-${chatId}`;
}

/**
 * 解析 Telegram 消息 ID。
 */
export function parseTelegramMessageId(message_id?: string): number | undefined {
  const raw = String(message_id || "").trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed) || parsed <= 0) {
    return undefined;
  }
  return parsed;
}

/**
 * 是否为群聊。
 */
export function isTelegramGroupChat(chatType?: string): boolean {
  return chatType === "group" || chatType === "supergroup";
}

/**
 * 构建可落盘的审计文本。
 */
export function buildTelegramAuditText(params: {
  rawText: string;
  hasIncomingAttachment: boolean;
  message: TelegramUpdate["message"];
}): string {
  const rawText = String(params.rawText ?? "");
  if (rawText.trim()) return rawText;
  if (!params.hasIncomingAttachment) return "[message] (no_text_or_supported_attachment)";

  const types: string[] = [];
  const message = params.message;
  if (message?.document) types.push("document");
  if (Array.isArray(message?.photo) && message.photo.length > 0) types.push("photo");
  if (message?.voice) types.push("voice");
  if (message?.audio) types.push("audio");
  if (message?.video) types.push("video");

  const uniq = Array.from(new Set(types)).filter(Boolean);
  const suffix = uniq.length > 0 ? ` (${uniq.join(", ")})` : "";
  return `[attachment]${suffix}`;
}

/**
 * 清理 bot mention。
 */
export function stripTelegramBotMention(
  text: string,
  botUsername?: string,
): string {
  if (!text) return text;
  if (!botUsername) return text.trim();
  const re = new RegExp(`\\s*@${escapeRegExp(botUsername)}\\b`, "ig");
  return text.replace(re, " ").replace(/\s+/g, " ").trim();
}

/** Telegram 每条消息只有一种主媒体；photo 数组是同一照片的多个尺寸。 */
export async function saveTelegramIncomingAttachments(params: {
  /** 下载到当前账号的私有暂存目录。 */
  downloader: Pick<TelegramApiClient, "downloadTelegramFile">;
  /** Telegram 入站消息，不包含引用消息的媒体。 */
  message: TelegramUpdate["message"];
}): Promise<InboundFile[]> {
  const { message, downloader } = params;
  if (!message) return [];
  const photo_id = pickBestTelegramPhotoFileId(message.photo);
  if (photo_id) return [await downloader.downloadTelegramFile(photo_id, "photo.jpg", "image/jpeg")];
  const media = message.document ?? message.voice ?? message.audio ?? message.video;
  if (!media?.file_id) return [];
  const filename = message.document?.file_name || message.audio?.file_name || message.video?.file_name
    || (message.voice ? "voice.ogg" : undefined);
  return [await downloader.downloadTelegramFile(media.file_id, filename, media.mime_type)];
}

/**
 * 选出最佳 photo file_id。
 */
function pickBestTelegramPhotoFileId(
  photo?: Array<{ file_id?: string; file_size?: number }>,
): string | undefined {
  if (!Array.isArray(photo) || photo.length === 0) return undefined;
  const sorted = [...photo].sort(
    (a, b) => Number(a?.file_size || 0) - Number(b?.file_size || 0),
  );
  const best = sorted[sorted.length - 1];
  return typeof best?.file_id === "string" ? best.file_id : undefined;
}

/**
 * 正则转义。
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
