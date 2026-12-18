/**
 * canonical Tool Part 的持久定位与版本固定派生。引用不包含路径，也不授予权限；
 * 宿主必须在当前 Agent 的只读 SessionStore 内解析，并验证快照摘要。
 * 分支可先验证本地复制的 Part 和保留的引用，再退回原会话；不得接受内容不同的同名 Part。
 */
import { createHash } from "node:crypto";
import type { ModelJsonValue, SessionAgentToolPart } from "@downcity/type";
import { project_tool_result } from "../messages/ToolResultProjection.js";
import { DISCLOSURE_VERSION, PREVIEW_TOKENS, RESULT_TOKENS, result_tokens } from "./ResultDisclosure.js";
import { assert_session_id } from "../../session/SessionIdentity.js";
import type { ResultLocation, ResultSnapshot } from "@/types/model/ResultReference.js";

export type { ResultLocation, ResultSnapshot } from "@/types/model/ResultReference.js";

/** 只对已清理的阅读值计算固定格式摘要。 */
export function result_digest(value: ModelJsonValue): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url");
}

/**
 * Part 定位符进入每个预览和续读页。限制转义后的长度，避免供应商的超长 ID 占满预览。
 * 独立前缀与普通 tool: 身份互斥；原始 tool_call_id 仍完整用于模型协议及工具事件匹配。
 */
export function tool_part_id(tool_call_id: string): string {
  // 扣除 JSON 字符串的两个引号，最多直接嵌入 64 个转义后的字节。
  return Buffer.byteLength(JSON.stringify(tool_call_id)) - 2 <= 64
    ? `tool:${tool_call_id}`
    : `tool-hash:${result_digest(tool_call_id)}`;
}

/** 生成可跨重启解析的引用；调用方只在持久化成功后向模型发布。 */
export function create_result_ref(location: ResultLocation, value: ModelJsonValue): string {
  assert_session_id(location.session_id);
  const { type, ...identity } = location;
  // v2 引用已发布到模型快照与消息中，编码继续使用固定的 category 字段。
  return `res_2_${Buffer.from(JSON.stringify({ ...identity, category: type, digest: result_digest(value) })).toString("base64url")}`;
}

/** 校验引用语法，位置只作为宿主读取参数，绝不拼接物理路径。 */
export function parse_result_ref(result_ref: string): ResultSnapshot {
  if (typeof result_ref !== "string" || !result_ref.startsWith("res_2_") || result_ref.length > 4096) throw new Error("result_ref_invalid");
  let value: Omit<ResultSnapshot, "type"> & { /** v2 编码中的来源类型。 */ category?: string };
  try { value = JSON.parse(Buffer.from(result_ref.slice(6), "base64url").toString()); }
  catch { throw new Error("result_ref_invalid"); }
  if (!value || typeof value.session_id !== "string" || typeof value.message_id !== "string" || typeof value.part_id !== "string"
    || typeof value.digest !== "string" || !Number.isSafeInteger(value.message_sequence) || value.message_sequence < 1
    || !value.message_id || !value.part_id || !/^[A-Za-z0-9_-]{43}$/u.test(value.digest)
    || (value.category !== undefined && (typeof value.category !== "string" || !value.category.trim()))
    || Object.keys(value).some(key => !["session_id", "message_id", "message_sequence", "part_id", "category", "digest"].includes(key))) throw new Error("result_ref_invalid");
  try { assert_session_id(value.session_id); } catch { throw new Error("result_ref_invalid"); }
  const { category, ...snapshot } = value;
  return category === undefined ? snapshot : { ...snapshot, type: category };
}

/** 统一阅读事实源；二进制只保留元信息，不将载荷当文本分页。 */
export function tool_result_value(part: SessionAgentToolPart): ModelJsonValue {
  return project_tool_result(part.output !== undefined ? part.output : part.error ?? null);
}

/** Validate JSON without stringify normalization: undefined, non-finite numbers and exotic objects are invalid. */
function assert_json_value(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || ancestors.has(value)) throw new Error("tool_terminal_model_output_invalid");
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error("tool_terminal_model_output_invalid");
  }
  ancestors.add(value);
  for (const item of Array.isArray(value) ? value : Object.values(value)) assert_json_value(item, ancestors);
  ancestors.delete(value);
}

/** Enforce the persisted v10 Tool contract without deriving or replacing its fixed view. */
export function assert_tool_terminal(part: SessionAgentToolPart): void {
  if (part.detail !== undefined || part.preview !== undefined) throw new Error("tool_summary_not_canonical");
  if (part.summary !== undefined) {
    if (!part.summary || typeof part.summary !== "object" || Array.isArray(part.summary)) throw new Error("tool_summary_invalid");
    assert_json_value(part.summary);
    if (Buffer.byteLength(JSON.stringify(part.summary)) > 8192) throw new Error("tool_summary_too_large");
  }
  if (part.disclosure_version !== undefined && part.disclosure_version !== 1 && part.disclosure_version !== 2 && part.disclosure_version !== DISCLOSURE_VERSION) {
    throw new Error("tool_disclosure_version_unsupported");
  }
  const terminal = part.state === "completed" || part.state === "failed";
  if (!terminal) {
    if (part.disclosure_version !== undefined || part.disclosure_budget !== undefined || part.model_output !== undefined || part.result_ref !== undefined) {
      throw new Error("tool_terminal_snapshot_on_running_part");
    }
    return;
  }
  if (part.disclosure_version === undefined || part.model_output === undefined || typeof part.result_ref !== "string") {
    throw new Error("tool_terminal_snapshot_required");
  }
  assert_json_value(part.model_output);
  const view = part.model_output;
  const folded = view && typeof view === "object" && !Array.isArray(view) && view.view === "folded_result";
  if (folded && (view.result_ref !== part.result_ref || view.status !== part.state)) {
    throw new Error("tool_terminal_model_view_conflict");
  }
  // 只校验写入时的计量规则，绝不按今天的阈值重新生成历史首次视图。
  if (part.disclosure_version === DISCLOSURE_VERSION) {
    if (part.disclosure_budget !== RESULT_TOKENS) throw new Error("tool_disclosure_budget_invalid");
    if (result_tokens(view) > (folded ? PREVIEW_TOKENS : RESULT_TOKENS)) throw new Error("result_disclosure_budget_exceeded");
  } else {
    const budget = part.disclosure_version === 1 ? 16_384 : part.disclosure_budget;
    if ((part.disclosure_version === 1 && part.disclosure_budget !== undefined)
      || (budget !== 16_384 && budget !== 32_768 && budget !== 65_536)) throw new Error("tool_disclosure_budget_invalid");
    if (Buffer.byteLength(JSON.stringify(view)) > budget) throw new Error("result_disclosure_budget_exceeded");
  }
  const snapshot = parse_result_ref(part.result_ref);
  // 完整视图必须等于隐私投影的摘要，拒绝错误的共享标记将原始二进制带入上下文。
  if (part.disclosure_version === DISCLOSURE_VERSION && !folded && result_digest(view) !== snapshot.digest) {
    throw new Error("tool_terminal_model_view_conflict");
  }
  if (snapshot.part_id !== part.part_id || snapshot.digest !== result_digest(tool_result_value(part))) {
    throw new Error("tool_terminal_result_ref_conflict");
  }
}

/** History and summaries read only the validated immutable first-disclosure snapshot. */
export function disclosed_tool_result(part: SessionAgentToolPart): ModelJsonValue {
  assert_tool_terminal(part);
  if (part.state !== "completed" && part.state !== "failed") throw new Error("tool_terminal_snapshot_required");
  return structuredClone(part.model_output!);
}
