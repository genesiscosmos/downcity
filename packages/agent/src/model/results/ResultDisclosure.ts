/**
 * Action 结果的无状态披露契约。完整返回阈值与折叠预览预算独立，所有预算按最终
 * JSON 的 UTF-8 字节计算；原文采用版本固定的 JSON 缩进或原始文本。
 * 主动分页不再次折叠，不改变共享位置，也不拆开 Unicode 代理对。
 * 游标绑定引用、格式版本与位置的摘要用于拒绝损坏/错配；授权由 canonical 读取边界负责。
 */
import { createHash } from "node:crypto";
import { default_result_bytes, content_result_bytes, max_result_bytes, type ModelJsonValue } from "@downcity/type";

/** 普通工具预算；历史 v1 快照固定使用此上限。 */
export const RESULT_BYTES = default_result_bytes;
/** 持久化披露格式版本；v2 将实际预算与首次视图一起固定。 */
export const DISCLOSURE_VERSION = 2;
/** 折叠首次视图的完整 JSON 上限，包含元信息、引用、游标及正文转义。 */
const preview_result_bytes = 8 * 1024;

/** 将 JSON 值转换为版本固定的稳定阅读文本。 */
export function result_text(value: ModelJsonValue): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** 计算最终载荷大小，包含 JSON 转义和信封。 */
export function result_bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** 将内部 UTF-16 边界编码为绑定同一快照的不透明游标。 */
function encode_cursor(result_ref: string, offset: number): string {
  const payload = `1:${offset}`;
  const checksum = createHash("sha256").update(result_ref).update("\0").update(payload).digest("base64url");
  return Buffer.from(`${payload}:${checksum}`).toString("base64url");
}

/** 校验游标版本、绑定、边界及规范编码，拒绝错配和损坏。 */
function decode_cursor(result_ref: string, cursor: string | undefined, text: string): number {
  if (cursor === undefined) return 0;
  if (typeof cursor !== "string" || cursor.length > 256) throw new Error("result_cursor_invalid");
  const match = /^1:(0|[1-9]\d*):[A-Za-z0-9_-]+$/.exec(Buffer.from(cursor, "base64url").toString());
  const offset = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length || encode_cursor(result_ref, offset) !== cursor
    || (offset > 0 && offset < text.length && /[\uD800-\uDBFF]/.test(text[offset - 1]!) && /[\uDC00-\uDFFF]/.test(text[offset]!))) {
    throw new Error("result_cursor_invalid");
  }
  return offset;
}

/** 在预算单调增长的前缀中查找最大 Unicode 码点边界。 */
function fit_prefix(text: string, budget: number, fits: (prefix: string) => boolean): string {
  let low = 0;
  let high = Math.min(text.length, budget);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    let end = middle;
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!) && /[\uDC00-\uDFFF]/.test(text[end]!)) end -= 1;
    if (fits(text.slice(0, end))) low = middle;
    else high = middle - 1;
  }
  if (low < text.length && /[\uD800-\uDBFF]/.test(text[low - 1]!) && /[\uDC00-\uDFFF]/.test(text[low]!)) low -= 1;
  return text.slice(0, low);
}

/** 阈值内保持业务结构，超过阈值才生成最多 8 KiB 的头尾预览；调用者先持久化后发布。 */
export function disclose_result(value: ModelJsonValue, result_ref: string, status: "completed" | "failed", fold_threshold = default_result_bytes): ModelJsonValue {
  if (!Number.isSafeInteger(fold_threshold) || fold_threshold < default_result_bytes || fold_threshold > max_result_bytes) throw new Error("result_budget_invalid");
  if (result_bytes(value) <= fold_threshold) return value;
  const text = result_text(value);
  let total_characters = 0;
  let total_lines = text === "" ? 0 : 1;
  for (const character of text) {
    total_characters += 1;
    if (character === "\n") total_lines += 1;
  }
  const total_bytes = Buffer.byteLength(text);
  const tail_characters = Array.from(text.slice(-preview_result_bytes)).slice(-1500);
  const tail_source = tail_characters.reverse().join("");
  const make_packet = (head: string, tail: string): ModelJsonValue => {
    const omitted_characters = total_characters - Array.from(head).length - Array.from(tail).length;
    return { view: "folded_result", status, result_ref, format: typeof value === "string" ? "text" : "json_text",
      total_bytes, total_lines,
      omitted_characters, preview: `${head}\n……（已折叠 ${omitted_characters} 个字符）……\n${tail}`,
      next_cursor: encode_cursor(result_ref, head.length) };
  };
  // 尾部及信封控制在预览预算约四分之一内；完整视图始终按独立的 8 KiB 预算裁剪。
  const reverse_text = (item: string): string => Array.from(item).reverse().join("");
  const tail = reverse_text(fit_prefix(tail_source, preview_result_bytes,
    (item) => result_bytes(make_packet("", reverse_text(item))) <= Math.floor(preview_result_bytes / 4)));
  let head = fit_prefix(text, preview_result_bytes, (item) => result_bytes(make_packet(item, tail)) <= preview_result_bytes);
  const line_end = head.lastIndexOf("\n");
  if (line_end >= head.length / 2) head = head.slice(0, line_end + 1);
  return make_packet(head, tail);
}

/** 读取同一稳定原文的一页；普通行优先保持完整，超长行在安全字符边界分页。 */
export function read_result_page(value: ModelJsonValue, result_ref: string, cursor?: string, limit = 100): ModelJsonValue {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error("result_limit_invalid: expected 1..200");
  const text = result_text(value);
  const start = decode_cursor(result_ref, cursor, text);
  let end = start;
  for (let lines = 0; lines < limit && end < text.length; lines += 1) {
    const newline = text.indexOf("\n", end);
    end = newline < 0 ? text.length : newline + 1;
  }
  const packet = (body: string): ModelJsonValue => {
    const next = start + body.length;
    return { view: "result_page", result_ref, format: typeof value === "string" ? "text" : "json_text", text: body,
      next_cursor: next === text.length ? null : encode_cursor(result_ref, next), eof: next === text.length };
  };
  let body = fit_prefix(text.slice(start, end), content_result_bytes, (item) => result_bytes(packet(item)) <= content_result_bytes);
  if (start + body.length < end) {
    const newline = body.lastIndexOf("\n");
    if (newline >= 0) body = body.slice(0, newline + 1);
  }
  if (!body && start < text.length) throw new Error("result_page_budget_exhausted");
  return packet(body);
}
