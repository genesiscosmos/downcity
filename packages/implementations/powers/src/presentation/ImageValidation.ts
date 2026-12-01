/**
 * 本地图片的有界结构检查。PNG 校验块 CRC、压缩流与扫描行大小；其它格式校验容器与尺寸。
 * 这是发布前排除缺失/非图/明显损坏文件的门槛，不替代浏览器最终像素解码。
 */
import { inflateSync } from "node:zlib";
import { read_image_dimensions } from "@downcity/type/workspace";

/** 对完整但有界的图片字节做结构检查；不依据文件扩展名判断。 */
export function validate_presentation_image(input: Uint8Array): void {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const invalid = () => { throw new Error("Unsupported or damaged local image; use a valid PNG, JPEG, GIF or WebP"); };
  if (bytes.length < 12) invalid();
  const dimensions = read_image_dimensions(bytes);
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0 || dimensions.width * dimensions.height > 40_000_000) invalid();
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const compressed: Buffer[] = [];
    let offset = 8;
    let ended = false;
    let header = false;
    let row_bytes = 0;
    let interlace = 0;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      if (offset + length + 12 > bytes.length) invalid();
      const kind = bytes.toString("ascii", offset + 4, offset + 8);
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) invalid();
      if (!header) {
        if (kind !== "IHDR" || length !== 13) invalid();
        const channels = new Map([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]).get(data[9]!);
        if (!channels || ![1, 2, 4, 8, 16].includes(data[8]!) || data[10] || data[11] || data[12]! > 1) invalid();
        row_bytes = Math.ceil(dimensions!.width * channels! * data[8]! / 8);
        interlace = data[12]!;
        header = true;
      } else if (kind === "IHDR") invalid();
      if (kind === "IDAT") compressed.push(data);
      offset += length + 12;
      if (kind === "IEND") { if (length) invalid(); ended = true; break; }
    }
    if (!ended || offset !== bytes.length || !compressed.length) invalid();
    const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: 170_000_000 });
    if (!raw.length || !interlace && raw.length !== (row_bytes + 1) * dimensions!.height) invalid();
    if (!interlace) for (let row = 0; row < raw.length; row += row_bytes + 1) if (raw[row]! > 4) invalid();
    return;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9 || !bytes.includes(Buffer.from([0xff, 0xda]))) invalid();
    return;
  }
  if (/^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) {
    if (bytes[bytes.length - 1] !== 0x3b || !bytes.includes(0x2c)) invalid();
    return;
  }
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    if (bytes.readUInt32LE(4) + 8 !== bytes.length) invalid();
    let offset = 12;
    while (offset + 8 <= bytes.length) { const size = bytes.readUInt32LE(offset + 4); offset += 8 + size + size % 2; }
    if (offset !== bytes.length) invalid();
    return;
  }
  invalid();
}

/** PNG 标准 CRC32；块有界，避免引入独立解码依赖。 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
