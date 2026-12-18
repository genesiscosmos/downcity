/**
 * Action 结果的无状态披露契约。完整返回阈值与折叠预览预算独立，所有预算按最终
 * JSON 的估算 token 计算；原文采用版本固定的 JSON 缩进或原始文本。
 * 主动分页不再次折叠，不改变共享位置，也不拆开 Unicode 代理对。
 * 游标绑定引用、格式版本与位置的摘要用于拒绝损坏/错配；授权由 canonical 读取边界负责。
 */
import { createHash } from "node:crypto";
import type { ModelJsonValue } from "@downcity/type";
import { estimate_context_tokens } from "../../session/input/composer/ContextTokenBudget.js";

/** v3 固定当前文本估算规则；改变计量方式必须升级披露版本。 */
export const DISCLOSURE_VERSION = 3;
/** 所有工具的首次完整结果及每个 lookup 页共用同一上限。 */
export const RESULT_TOKENS = 1_500;
/** 超限时只发送头尾预览，引用及游标也计入预算。 */
export const PREVIEW_TOKENS = 600;

/** 将 JSON 值转换为版本固定的稳定阅读文本。 */
export function result_text(value: ModelJsonValue): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** 计算最终载荷大小，包含 JSON 转义和信封。 */
export function result_tokens(value: ModelJsonValue): number {
  return estimate_context_tokens(JSON.stringify(value));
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
  // ASCII 最多三个码元一个 token，限制每次二分试算的临时字符串长度。
  let high = Math.min(text.length, budget * 3);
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

/** 预览游标接在头部之后；尾部只作提示，不参与续读位置计算。 */
export function disclose_result(value: ModelJsonValue, result_ref: string, status: "completed" | "failed"): ModelJsonValue {
  if (result_tokens(value) <= RESULT_TOKENS) return value;
  const text = result_text(value);
  let total_characters = 0;
  let total_lines = text === "" ? 0 : 1;
  for (const character of text) {
    total_characters += 1;
    if (character === "\n") total_lines += 1;
  }
  const total_bytes = Buffer.byteLength(text);
  const reverse_text = (item: string): string => Array.from(item).reverse().join("");
  const tail_source = reverse_text(text.slice(-PREVIEW_TOKENS * 3));
  const make_packet = (head: string, tail: string): ModelJsonValue => {
    const omitted_characters = total_characters - Array.from(head).length - Array.from(tail).length;
    return { view: "folded_result", status, result_ref, format: typeof value === "string" ? "text" : "json_text",
      total_bytes, total_lines,
      omitted_characters, preview: `${head}\n……（已折叠 ${omitted_characters} 个字符）……\n${tail}`,
      next_cursor: encode_cursor(result_ref, head.length) };
  };
  // 引用长度可变，扣掉固定开销后再把约四分之一的正文空间分给尾部。
  const overhead = result_tokens(make_packet("", ""));
  if (overhead > PREVIEW_TOKENS) {
    // 特长标识可能挤掉全部正文；保留从头读取所需的最小信息。
    return { view: "folded_result", status, result_ref };
  }
  const tail_budget = Math.floor((PREVIEW_TOKENS - overhead) / 4);
  const tail = reverse_text(fit_prefix(tail_source, tail_budget,
    item => result_tokens(make_packet("", reverse_text(item))) <= overhead + tail_budget));
  const fits = (item: string) => result_tokens(make_packet(item, tail)) <= PREVIEW_TOKENS;
  let head = fit_prefix(text, PREVIEW_TOKENS, fits);
  const line_end = head.lastIndexOf("\n");
  if (line_end >= head.length / 2 && fits(head.slice(0, line_end + 1))) head = head.slice(0, line_end + 1);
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
  const window = text.slice(start, end);
  const fits = (item: string) => result_tokens(packet(item)) <= RESULT_TOKENS;
  // 最后一页无游标，先试完整页，再按有游标的包装开销截取。
  let body = window.length <= RESULT_TOKENS * 3 && fits(window) ? window : fit_prefix(window, RESULT_TOKENS, fits);
  if (start + body.length < end) {
    const newline = body.lastIndexOf("\n");
    if (newline >= 0) body = body.slice(0, newline + 1);
  }
  if ((!body && start < text.length) || !fits(body)) throw new Error("result_page_budget_exhausted");
  return packet(body);
}
