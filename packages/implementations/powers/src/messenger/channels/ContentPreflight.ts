/**
 * 出站内容的无副作用预检：在首条平台请求前校验所有块，并解析调用方声明的本地根目录。
 * Runtime 可复用此入口；预检只消除已知输入错误，不保证后续平台请求原子投递。
 */
import { MESSENGER_ATTACHMENT_MAX_BYTES } from "../runtime/MessengerOutboundContent.js";
import { QQ_UPLOAD_LIMIT } from "./qq/QqTarget.js";
import fs from "fs-extra";
import path from "node:path";
import type {
  MessengerChannelContentParams,
  MessengerContentBlock,
} from "@/messenger/types/MessengerContent.js";
import { is_remote_attachment_url, resolve_messenger_attachment_target } from "./AttachmentPath.js";

/** 校验有序内容，返回附件 source 已解析为真实绝对路径的副本，不修改原始输入。 */
export async function preflight_messenger_content(
  params: MessengerChannelContentParams,
  platform: "telegram" | "feishu" | "qq" | "wechat",
): Promise<MessengerContentBlock[]> {
  const label = { telegram: "Telegram", feishu: "Feishu", qq: "QQ", wechat: "WeChat" }[platform];
  if (!String(params.chatId ?? "").trim()) throw new Error("Missing chatId");
  if (!Array.isArray(params.content) || params.content.length === 0) {
    throw new Error("Messenger content must contain at least one block");
  }
  if (!Array.isArray(params.attachment_roots)
    || params.attachment_roots.some((root) => typeof root !== "string" || !root.trim() || !path.isAbsolute(root))) {
    throw new Error("attachment_roots must be an array of absolute directory paths");
  }

  if (platform !== "telegram" && (params.thread_id || params.messageThreadId !== undefined)) {
    throw new Error(`${label} structured messages do not support thread_id`);
  }
  if (params.reply_to_message && !params.message_id?.trim()) {
    throw new Error("Messenger reply requires message_id");
  }

  const normalized_content: MessengerContentBlock[] = [];
  let real_roots: string[] | undefined;
  for (const [block_index, block] of params.content.entries()) {
    if (!block || typeof block !== "object") throw new Error(`Invalid content block at index ${block_index}`);
    if (block.type === "text") {
      if (typeof block.text !== "string" || !block.text.trim()) {
        throw new Error(`Content text at index ${block_index} must not be empty`);
      }
      normalized_content.push({ type: "text", text: block.text });
      continue;
    }
    if (!["file", "image", "voice", "audio", "video"].includes(block.type)) {
      throw new Error(`Unsupported ${platform} content type at index ${block_index}: ${String(block.type)}`);
    }
    if (typeof block.source !== "string" || !block.source.trim()) {
      throw new Error(`Attachment source at index ${block_index} must not be empty`);
    }
    if (block.caption !== undefined && typeof block.caption !== "string") {
      throw new Error(`Attachment caption at index ${block_index} must be a string`);
    }
    if (platform === "telegram" && (block.caption?.length ?? 0) > 1024) {
      throw new Error(`Telegram attachment caption at index ${block_index} exceeds 1024 characters`);
    }
    const source = block.source.trim();
    if (is_remote_attachment_url(source)) {
      if (platform !== "telegram") throw new Error(`${label} attachments do not support HTTP(S) URLs; provide a local file path`);
      const parsed_url = new URL(source);
      if (!parsed_url.hostname) throw new Error(`Invalid attachment URL at index ${block_index}`);
      normalized_content.push({ ...block, source });
      continue;
    }
    if (params.attachment_roots.length === 0) {
      throw new Error("Local attachments require explicit attachment_roots");
    }
    const target = resolve_messenger_attachment_target({
      path_or_url: source,
      roots: params.attachment_roots,
      fallback_root: params.attachment_roots[0]!,
    });
    real_roots ??= await Promise.all(params.attachment_roots.map((root) => fs.realpath(root)));
    const real_path = await fs.realpath(target.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw new Error(`Attachment not found: ${source}`);
      throw error;
    });
    if (!real_roots.some((root) => real_path === root || real_path.startsWith(root + path.sep))) {
      throw new Error(`Attachment resolves outside the allowed roots: ${source}`);
    }
    const stat = await fs.stat(real_path);
    if (!stat.isFile()) throw new Error(`Attachment path is not a file: ${source}`);
    if (platform === "qq" && (!stat.size || stat.size > QQ_UPLOAD_LIMIT)) {
      throw new Error("QQ file must be nonempty and at most 5 MiB");
    }
    if (platform === "wechat" && (!stat.size || stat.size > MESSENGER_ATTACHMENT_MAX_BYTES)) {
      throw new Error("微信附件不能为空或超过 8 MiB");
    }
    await fs.access(real_path, fs.constants.R_OK);
    normalized_content.push({ ...block, source: real_path });
  }
  return normalized_content;
}
