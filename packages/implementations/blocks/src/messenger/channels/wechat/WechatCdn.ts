/**
 * iLink 媒体传输边界。仅 getuploadurl 经登录账号请求，CDN 请求不带账号凭据。
 * 密钥、签名 URL 和平台原始响应只存在于当前操作，不能写入 Inbox、日志或回执。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { outbound_http_fetch } from "@downcity/city/http";

/** 平台优先返回完整地址；只允许微信 CDN，不跟随重定向。 */
function cdn_url(full_url: unknown, operation: "upload" | "download", param: unknown, filekey?: string): string {
  if (typeof full_url === "string" && full_url.trim()) {
    const url = new URL(full_url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.endsWith(".cdn.weixin.qq.com")) {
      throw new Error("微信媒体地址无效");
    }
    return url.href;
  }
  if (typeof param !== "string" || !param) throw new Error("微信媒体缺少传输参数");
  const query = `encrypted_query_param=${encodeURIComponent(param)}${filekey ? `&filekey=${filekey}` : ""}`;
  return `https://novac2c.cdn.weixin.qq.com/c2c/${operation}?${query}`;
}

/** 每个附件使用独立随机密钥，长度和摘要分别按协议取密文和原文。 */
export async function upload_wechat_media(
  data: Buffer, media_type: number, peer_id: string, signal: AbortSignal,
  authorize: (body: Record<string, unknown>) => Promise<Record<string, unknown>>,
) {
  signal.throwIfAborted();
  const key = randomBytes(16);
  const filekey = randomBytes(16).toString("hex");
  const cipher = createCipheriv("aes-128-ecb", key, null);
  const payload = Buffer.concat([cipher.update(data), cipher.final()]);
  const aeskey = key.toString("hex");
  const ticket = await authorize({
    filekey, media_type, to_user_id: peer_id, rawsize: data.length, rawfilemd5: createHash("md5").update(data).digest("hex"),
    filesize: payload.length, no_need_thumb: true, aeskey,
  });
  try {
    const url = cdn_url(ticket.upload_full_url, "upload", ticket.upload_param, filekey);
    const response = await outbound_http_fetch(url, {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: payload,
      redirect: "manual", signal, timeout_ms: 30_000,
    });
    const param = response.headers.get("x-encrypted-param");
    await response.body?.cancel();
    if (!response.ok || !param) throw new Error();
    return {
      media: { encrypt_query_param: param, aes_key: Buffer.from(aeskey).toString("base64"), encrypt_type: 1 },
      encrypted_size: payload.length,
    };
  } catch {
    signal.throwIfAborted();
    throw new Error("微信附件上传失败，尚未发送消息");
  }
}

/** 入站图片的独立十六进制密钥优先。其他消息可能以 Base64 包装原始字节或十六进制文本。 */
function media_key(hex: unknown, encoded: unknown): Buffer | undefined {
  if (typeof hex === "string" && /^[a-f0-9]{32}$/i.test(hex)) return Buffer.from(hex, "hex");
  if (!encoded && !hex) return undefined;
  if (typeof encoded === "string" && encoded.length <= 48) {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length === 16) return bytes;
    const text = bytes.toString("latin1");
    if (/^[a-f0-9]{32}$/i.test(text)) return Buffer.from(text, "hex");
  }
  throw new Error("微信媒体密钥格式无效");
}

/** 先按剩余预算限制网络读取，再检查解密后的实际字节数。无密钥的明文仅适用于图片。 */
export async function download_wechat_media(
  item: Record<string, unknown>, image: boolean, limit: number, signal: AbortSignal,
): Promise<Buffer> {
  const media = item.media as Record<string, unknown> | undefined;
  const key = media_key(image ? item.aeskey : undefined, media?.aes_key);
  if ((!image && !key) || limit <= 0) throw new Error("微信媒体缺少密钥或超出大小限制");
  const url = cdn_url(media?.full_url, "download", media?.encrypt_query_param);
  const response = await outbound_http_fetch(url, { redirect: "manual", signal, timeout_ms: 30_000 });
  const max_size = key ? limit + 16 : limit;
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > max_size) {
    await response.body?.cancel();
    throw new Error("微信附件下载失败或文件过大");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max_size) {
      await reader.cancel();
      throw new Error("微信附件过大");
    }
    chunks.push(value);
  }
  signal.throwIfAborted();
  const payload = Buffer.concat(chunks, size);
  const decipher = key && createDecipheriv("aes-128-ecb", key, null);
  const data = decipher ? Buffer.concat([decipher.update(payload), decipher.final()]) : payload;
  if (!data.length || data.length > limit) throw new Error("微信附件大小无效");
  return data;
}
