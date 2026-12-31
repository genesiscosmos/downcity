/**
 * 上传图片自动披露的文件签名白名单。仅检查已受大小限制的字节，不下载、转码或执行内容。
 * PNG / WebP 的动画标记必须按真实块边界解析，不能在像素压缩内容中搜索字符串。
 */

/** 有限文件头筛选；避免为未知 MIME 的 JSON 或二进制加载正文。 */
export function is_automatic_image_header(bytes: Buffer): boolean {
  return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    || (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
}

/** 返回识别出的类型和对应字节，确保投影不会重新带上 JPEG 尾部的非图片数据。 */
export function parse_automatic_image(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const payload = jpeg_payload(bytes);
    return payload && { media_type: "image/jpeg", payload };
  }
  const media_type = png_or_webp_type(bytes);
  return media_type ? { media_type, payload: bytes } : undefined;
}

/**
 * 按 JPEG 段长度跳过元数据（可能内嵌缩略图），只在标记边界识别 EOI。
 * 扫描中 FF00 是转义，RST 不结束扫描；渐进式图片可以有多次扫描。
 * 这里只验证段边界，不解码像素。返回原缓冲区的只读用途视图。
 */
function jpeg_payload(bytes: Buffer): Buffer | undefined {
  let offset = 2;
  let has_frame = false;
  let has_scan = false;
  let scanning = false;
  while (offset < bytes.length) {
    if (scanning) offset = bytes.indexOf(0xff, offset);
    if (offset < 0 || bytes[offset] !== 0xff) return undefined;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined) return undefined;
    if (marker === 0 || (marker >= 0xd0 && marker <= 0xd7)) {
      if (!scanning) return undefined;
      continue;
    }
    if (marker === 0xd9) return has_scan ? bytes.subarray(0, offset) : undefined;
    if (marker === 0x01) continue;
    if (marker < 0xc0 || marker === 0xd8 || offset + 2 > bytes.length) return undefined;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return undefined;
    scanning = marker === 0xda;
    if (scanning) {
      if (!has_frame || length < 8 || length !== 6 + 2 * bytes[offset + 2]!) return undefined;
      has_scan = true;
    } else if (marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 11 || length !== 8 + 3 * bytes[offset + 7]!) return undefined;
      has_frame = true;
    }
    offset += length;
  }
  return undefined;
}

/** 按块检查静态 PNG 和 WebP；不完整块、动画和未知格式返回 undefined。 */
function png_or_webp_type(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    let offset = 8;
    let header = false;
    while (offset + 12 <= bytes.length) {
      const size = bytes.readUInt32BE(offset);
      const kind = bytes.toString("ascii", offset + 4, offset + 8);
      if (offset + 12 + size > bytes.length || kind === "acTL") return undefined;
      if (!header) {
        if (kind !== "IHDR" || size !== 13) return undefined;
        header = true;
      }
      if (kind === "IEND") return size === 0 && header ? "image/png" : undefined;
      offset += 12 + size;
    }
    return undefined;
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF"
    && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length) {
    let offset = 12;
    let image = false;
    while (offset + 8 <= bytes.length) {
      const kind = bytes.toString("ascii", offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      if (offset + 8 + size > bytes.length || kind === "ANIM" || kind === "ANMF") return undefined;
      if (kind === "VP8X" && (size < 10 || (bytes[offset + 8]! & 2) !== 0)) return undefined;
      if (kind === "VP8 " || kind === "VP8L") image = size > 0;
      offset += 8 + size + size % 2;
    }
    return offset === bytes.length && image ? "image/webp" : undefined;
  }
  return undefined;
}
