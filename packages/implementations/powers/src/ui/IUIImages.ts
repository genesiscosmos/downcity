/** IUI 发布前检查编译器枚举的静态图片。只有 Workspace 读取本地字节，远程资源留给浏览器。 */
import type { PowerContext } from "@downcity/city/power";
import { validate_ui_image } from "./ImageValidation.js";
import { describe_ui_resource } from "./Resources.js";

const file_limit = 8 * 1024 * 1024;
const total_limit = 32 * 1024 * 1024;

/** 编译器限制了 data URL 语法和长度。回编码检查填充，再核对声明类型和文件签名。 */
function decode_inline_image(source: string): Buffer {
  const [header, encoded] = source.split(",");
  if (!header || !encoded) throw new Error("Invalid inline image");
  const bytes = Buffer.from(encoded, "base64");
  const canonical = bytes.toString("base64");
  if (encoded !== canonical && encoded !== canonical.replace(/=+$/, "")) throw new Error("Invalid inline image base64");
  const signatures: Record<string, number> = { png: 0x89, jpeg: 0xff, gif: 0x47, webp: 0x52 };
  const format = header.slice("data:image/".length, -";base64".length).toLowerCase();
  if (!bytes.length || signatures[format] !== bytes[0]) throw new Error("Inline image type mismatch");
  return bytes;
}

/** 通用尺寸读取器未覆盖 GIF。检查画布、颜色表、帧和子块边界；像素解码由浏览器负责。 */
function validate_gif(bytes: Buffer): void {
  const invalid = new Error("Invalid or damaged GIF image");
  if (bytes.length < 14) throw invalid;
  const table_size = (flags: number) => flags & 0x80 ? 6 << (flags & 7) : 0;
  function check_size(offset: number) {
    const pixels = bytes.readUInt16LE(offset) * bytes.readUInt16LE(offset + 2);
    if (!pixels || pixels > 40_000_000) throw invalid;
  }
  check_size(6);
  let offset = 13 + table_size(bytes[10]!);
  let has_frame = false;
  while (offset < bytes.length) {
    const tag = bytes[offset++];
    if (tag === 0x3b && has_frame && offset === bytes.length) return;
    if (tag === 0x21) {
      offset++; // 扩展标签，随后是长度前缀的数据子块。
    } else if (tag === 0x2c && offset + 9 <= bytes.length) {
      check_size(offset + 4);
      offset += 9 + table_size(bytes[offset + 8]!);
      const code_size = bytes[offset++];
      if (!code_size || code_size < 2 || code_size > 8 || !bytes[offset]) throw invalid;
      has_frame = true;
    } else throw invalid;
    while (offset < bytes.length && bytes[offset]) offset += 1 + bytes[offset]!;
    offset++; // 子块结束标记。
  }
  throw invalid;
}

/** 首次失败即终止发布，错误只使用资源描述，不回显内联数据。 */
export async function validate_iui_images(context: PowerContext, images: string[]): Promise<string | null> {
  const signal = AbortSignal.any([context.call.abort_signal, AbortSignal.timeout(15_000)]);
  let total_bytes = 0;
  for (const source of images) {
    if (/^https?:\/\//i.test(source)) continue;
    try {
      signal.throwIfAborted();
      let bytes: Uint8Array;
      if (source.startsWith("/")) {
        if (!context.workspace) throw new Error("Local images require a bound Workspace");
        bytes = await context.workspace.read_file(source, file_limit, signal);
        if (bytes.byteLength > file_limit) throw new Error("Local image exceeds 8 MiB");
        total_bytes += bytes.byteLength;
        if (total_bytes > total_limit) throw new Error("Local images exceed 32 MiB total budget");
      } else bytes = decode_inline_image(source);
      const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (/^GIF8[79]a$/.test(buffer.toString("latin1", 0, 6))) validate_gif(buffer);
      else validate_ui_image(bytes);
      signal.throwIfAborted();
    } catch (reason) {
      return `Image validation failed: ${describe_ui_resource(source)}. ${reason instanceof Error ? reason.message : "Resource unavailable"}`;
    }
  }
  return null;
}
