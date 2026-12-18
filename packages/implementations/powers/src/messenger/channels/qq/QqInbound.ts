/** QQ 官方单聊与群 @ 事件。只提取明确的身份和消息字段，不透传事件凭据或 CDN 链接。 */
import { z } from "zod";
import { outbound_http_fetch } from "@downcity/city/http";
import type { PowerTown } from "@downcity/city/power";
import { save_inbound_file, release_inbound_files, type InboundFile } from "../../runtime/InboundFiles.js";
import { MESSENGER_ATTACHMENT_MAX_BYTES } from "../../runtime/MessengerOutboundContent.js";

const open_id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const attachment = z.object({
  url: z.string().optional(), filename: z.string().optional(), content_type: z.string().optional(),
  voice_wav_url: z.string().optional(), asr_refer_text: z.string().optional(),
});
const message = z.object({
  id: z.string().trim().min(1), timestamp: z.string().optional(), content: z.string().optional(),
  group_openid: open_id.optional(), attachments: z.array(attachment).nullish(),
  author: z.object({
    user_openid: open_id.optional(), member_openid: open_id.optional(), bot: z.boolean().optional(),
    username: z.string().optional(), member_nickname: z.string().optional(),
  }),
});

/** 群成员身份不使用群 OpenID 代替。群 @ 事件中的机器人前缀已由平台去除。 */
export function parse_qq_message(group: boolean, data: unknown) {
  const parsed = message.safeParse(data);
  if (!parsed.success || parsed.data.author.bot) return;
  const item = parsed.data;
  const user_id = group ? item.author.member_openid : item.author.user_openid;
  if (!user_id || (group && !item.group_openid)) return;
  const username = item.author.member_nickname || item.author.username;
  return {
    chatId: group ? `group:${item.group_openid}` : `c2c:${user_id}`,
    chatType: group ? "group" : "private", user_id, username, chatTitle: group ? undefined : username,
    message_id: item.id, receivedAt: item.timestamp, text: item.content?.trim() || "",
    attachments: item.attachments ?? [],
  };
}

/** 只访问腾讯分发域名，拒绝重定向；对解码后的响应流执行实际字节计数。 */
async function download(source: string, limit: number, signal: AbortSignal): Promise<Buffer> {
  const url = new URL(source.startsWith("//") ? `https:${source}` : source);
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !/\.(qq\.com|qpic\.cn|gtimg\.cn|qlogo\.cn|myqcloud\.com)$/.test(url.hostname)) {
    throw new Error("Invalid QQ media URL");
  }
  const response = await outbound_http_fetch(url.href, { redirect: "manual", signal, timeout_ms: 20_000 });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("QQ attachment unavailable or too large");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("QQ attachment too large"); }
    chunks.push(value);
  }
  if (!size) throw new Error("Empty QQ attachment");
  return Buffer.concat(chunks, size);
}

/** 仅在 QQ 没有提供识别文本且完整目录中恰有一个 ASR 时调用该绑定。 */
async function transcribe(models: PowerTown["models"], bytes: Buffer, media_type: string, signal: AbortSignal) {
  const catalog = await models.list({ signal });
  if (catalog.sources.some(source => source.status !== "available")) return;
  const candidates = catalog.items.filter(entry => entry.modalities.includes("asr"));
  const selected = candidates[0];
  if (!selected || candidates.length !== 1) return;
  const result = await models.asr({ model: selected.model, binding_id: selected.binding_id, signal,
    input: { data_url: `data:${media_type};base64,${bytes.toString("base64")}`, media_type },
  });
  return result.text?.trim();
}

/** 附件部分失败仍保留正文和可用转写。每条消息限制总字节与请求数，取消时释放未入队文件。 */
export async function receive_qq_files(items: z.infer<typeof attachment>[], root: string, signal: AbortSignal, models?: PowerTown["models"]) {
  const files: InboundFile[] = [];
  const notes: string[] = [];
  let remaining = MESSENGER_ATTACHMENT_MAX_BYTES;
  for (const item of items.slice(0, 8)) {
    const kind = item.content_type?.toLowerCase() ?? "file";
    const voice = kind === "voice" || kind.startsWith("audio/");
    const wav = voice && item.voice_wav_url;
    const mime = wav ? "audio/wav" : kind === "voice" ? "audio/silk"
      : /^[a-z]+\/[a-z0-9.+-]+$/.test(kind) ? kind : "application/octet-stream";
    const filename = wav ? "voice.wav" : item.filename?.replace(/[\\/\x00-\x1f]/g, "_").slice(-160) || "attachment";
    let transcript = voice ? item.asr_refer_text?.trim() : undefined;
    try {
      const data = await download(wav || item.url || "", remaining, signal);
      remaining -= data.length;
      files.push(await save_inbound_file(root, filename, mime, data));
      if (voice && !transcript && models) {
        transcript = await transcribe(models, data, mime, AbortSignal.any([signal, AbortSignal.timeout(30_000)])).catch(() => undefined);
      }
    } catch {
      notes.push("[QQ 附件不可用或超过大小限制]");
    }
    if (signal.aborted) { await release_inbound_files(root, files); signal.throwIfAborted(); }
    if (voice) notes.push(transcript ? `[QQ 语音转写] ${transcript}` : "[QQ 语音未能转写]");
  }
  if (items.length > 8) notes.push("[QQ 仅接收前 8 个附件]");
  return { files, notes };
}
