/**
 * iLink 内容适配：平台上传类型与消息类型编号不同，映射只在这里维护。
 * 出站先准备所有附件，入站只在准入通过后读取原件并暂存到当前账号。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { release_inbound_files, save_inbound_file, type InboundFile } from "../../runtime/InboundFiles.js";
import { MESSENGER_ATTACHMENT_MAX_BYTES } from "../../runtime/MessengerOutboundContent.js";
import type { MessengerContentBlock } from "../../types/MessengerContent.js";
import { download_wechat_media, upload_wechat_media } from "./WechatCdn.js";
import { prepare_wechat_voice, receive_wechat_voice } from "./WechatVoice.js";

const upload_types = { image: 1, video: 2, file: 3, audio: 3, voice: 4 } as const;
const media_fields = new Map([[2, "image_item"], [3, "voice_item"], [4, "file_item"], [5, "video_item"]]);

/** 按 iLink 约定每次只提交一个 item；合并相邻正文，说明文字紧跟对应附件。 */
export async function prepare_wechat_items(
  blocks: MessengerContentBlock[], peer_id: string, signal: AbortSignal,
  authorize: (body: Record<string, unknown>) => Promise<Record<string, unknown>>,
) {
  const items: Record<string, unknown>[] = [];
  const texts: string[] = [];
  function flush_text() {
    if (texts.length) items.push({ type: 1, text_item: { text: texts.splice(0).join("\n") } });
  }
  for (const block of blocks) {
    signal.throwIfAborted();
    if (block.type === "text") { texts.push(block.text); continue; }
    flush_text();
    const bytes = await readFile(block.source, { signal });
    if (!bytes.length || bytes.length > MESSENGER_ATTACHMENT_MAX_BYTES) throw new Error("微信附件不能为空或超过 8 MiB");
    const voice = block.type === "voice" ? await prepare_wechat_voice(bytes) : undefined;
    const { media, encrypted_size } = await upload_wechat_media(voice?.data ?? bytes, upload_types[block.type], peer_id, signal, authorize);
    if (block.type === "image") items.push({ type: 2, image_item: { media, mid_size: encrypted_size } });
    else if (block.type === "video") items.push({ type: 5, video_item: { media, video_size: encrypted_size } });
    else if (voice) {
      items.push({ type: 3, voice_item: { media, encode_type: 6, sample_rate: 24000, bits_per_sample: 16, playtime: voice.playtime } });
    } else {
      // 移除快照目录中 Messenger 添加的块序号。
      const file_name = path.basename(block.source).replace(/^\d+-/, "");
      items.push({ type: 4, file_item: { media, file_name, len: String(bytes.length) } });
    }
    if (block.caption?.trim()) texts.push(block.caption);
  }
  flush_text();
  return items;
}

/** 图片没有文件名，按原件签名标注格式，未知内容不伪装成 JPEG。 */
function image_format(data: Buffer) {
  if (data.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "jpeg";
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (data.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (data.toString("latin1", 8, 12) === "WEBP") return "webp";
  return undefined;
}

/** 显示名永远不参与磁盘寻址；文件消息也保留 PDF 和常见音频的类型信息。 */
async function describe_file(type: number, item: Record<string, unknown>, data: Buffer, limit: number) {
  if (type === 3) return receive_wechat_voice(data, item.encode_type, limit);
  if (type === 5) return { data, filename: "video.mp4", mime: "video/mp4" };
  const format = image_format(data);
  const name = typeof item.file_name === "string" ? item.file_name.replace(/[\\/\x00-\x1f]/g, "_").trim().slice(-160) : "";
  const filename = name || (format ? `image.${format}` : "attachment.bin");
  const mime = format ? `image/${format}` : data.toString("latin1", 0, 5) === "%PDF-" ? "application/pdf"
    : /\.mp3$/i.test(filename) ? "audio/mpeg" : /\.wav$/i.test(filename) ? "audio/wav" : "application/octet-stream";
  return { data, filename, mime };
}

/** 同一入站消息共用 8 MiB 预算。个别失败保留正文和其他文件；存储错误交给轮询重试。 */
export async function receive_wechat_files(items: Record<string, unknown>[], root: string, signal: AbortSignal) {
  const files: InboundFile[] = [];
  const notes: string[] = [];
  let remaining = MESSENGER_ATTACHMENT_MAX_BYTES;
  let failed = items.length > 10;
  try {
    for (const block of items.slice(0, 10)) {
      signal.throwIfAborted();
      const type = typeof block.type === "number" ? block.type : 0;
      const field = media_fields.get(type);
      const value = field && block[field];
      if (!value || typeof value !== "object") { failed = true; continue; }
      const item = value as Record<string, unknown>;
      if (type === 3 && typeof item.text === "string" && item.text.trim()) notes.push(`[微信语音转写] ${item.text.trim()}`);
      let file;
      try {
        const data = await download_wechat_media(item, type === 2, remaining, signal);
        file = await describe_file(type, item, data, remaining);
        remaining -= Math.max(file.data.length, data.length);
      } catch {
        signal.throwIfAborted();
        failed = true;
        continue;
      }
      files.push(await save_inbound_file(root, file.filename, file.mime, file.data));
    }
    signal.throwIfAborted();
    return { files, notes, failed };
  } catch (error) {
    await release_inbound_files(root, files);
    throw error;
  }
}
