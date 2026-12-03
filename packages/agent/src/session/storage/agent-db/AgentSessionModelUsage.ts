/**
 * 已提交响应的实际计量。写入只由 canonical 消息事务调用；只读查询不恢复执行器。
 * Session revision 排序新增和删除事实；commit_order 固定单次请求的提交顺序。
 */
import { isDeepStrictEqual as is_deep_strict_equal } from "node:util";
import type { DatabaseSync } from "node:sqlite";
import type { SessionContextSourceEstimate, SessionContextUsage, SessionContextUsageState, SessionMessage } from "@downcity/type";
import type { AgentSessionDatabase } from "./AgentSessionDatabase.js";
import { AgentSessionCatalog } from "./AgentSessionCatalog.js";

/** 原子响应事务内调用；实际计量与可选来源估算共享请求身份。 */
export function commit_session_model_usage(database: DatabaseSync, session_key: number, message: SessionMessage,
  usage: Omit<SessionContextUsage, "commit_order">, commit_order: number, retained_boundary?: number): void {
  if (message.role !== "agent" || usage.source !== "provider_usage" || message.turn_id !== usage.turn_id) {
    throw new Error("session_model_usage_identity_conflict");
  }
  const parts = message.parts.filter(part => "step_id" in part && part.step_id === usage.step_id);
  if (parts.some(part => (part.type === "text" || part.type === "reasoning") && part.state !== "done"
    || part.type === "tool" && part.state === "input-streaming")) throw new Error("session_model_usage_response_incomplete");
  // Forks preserve even empty closing responses at their original boundary, before later steps.
  const boundary = retained_boundary === undefined ? parts.at(-1) ?? message.parts.at(-1)
    : message.parts.find(part => part.sequence === retained_boundary);
  const safe_token = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  if (!safe_token(usage.input_tokens) || !safe_token(usage.measured_at)
    || usage.cached_input_tokens !== undefined && (!safe_token(usage.cached_input_tokens) || usage.cached_input_tokens > usage.input_tokens)
    || usage.output_tokens !== undefined && !safe_token(usage.output_tokens)
    || usage.context_window !== null && (!safe_token(usage.context_window) || usage.context_window === 0)) {
    throw new Error("session_model_usage_invalid");
  }
  if (usage.source_estimate !== undefined) validate_source_estimate(usage.source_estimate);
  database.prepare(`INSERT INTO session_model_usage(session_key, message_id, turn_id, step_id, request_id,
    commit_order, response_end_sequence, response_part_id, measured_at, model_id, model_name,
    context_window, input_tokens, cached_input_tokens, output_tokens, source_estimate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(session_key, message.message_id, usage.turn_id, usage.step_id, usage.request_id, commit_order,
      boundary?.sequence ?? 0, boundary?.part_id ?? null, usage.measured_at, usage.model_id, usage.model_name ?? null,
      usage.context_window, usage.input_tokens, usage.cached_input_tokens ?? null, usage.output_tokens ?? null,
      usage.source_estimate === undefined ? null : JSON.stringify(usage.source_estimate));
}

/** 不同派发操作重送同一请求时仅接受完全相同的已提交快照，拒绝重绑定或覆盖。 */
export function is_committed_usage_replay(database: DatabaseSync, session_key: number, current: SessionMessage,
  candidate: SessionMessage, usage: Omit<SessionContextUsage, "commit_order">): boolean {
  const row = database.prepare("SELECT * FROM session_model_usage WHERE session_key = ? AND request_id = ?").get(session_key, usage.request_id);
  if (!row) return false;
  const { commit_order: _order, ...saved } = decode_usage(row);
  if (row.message_id !== candidate.message_id || !is_deep_strict_equal(saved, usage) || !is_deep_strict_equal(current, candidate)) {
    throw new Error("session_model_usage_request_conflict");
  }
  return true;
}

/** 分支消息提交时复制明确保留边界内的事实，重绑定 Session/Message/Turn。 */
export function copy_session_model_usage(database: DatabaseSync, session_key: number, message: SessionMessage): void {
  if (message.role !== "agent" || !message.origin) return;
  const turn_id = message.turn_id;
  if (!turn_id) return;
  const source = database.prepare("SELECT session_key FROM sessions WHERE session_id = ?").get(message.origin.session_id);
  if (!source) throw new Error("session_model_usage_origin_missing");
  const rows = database.prepare(`SELECT * FROM session_model_usage WHERE session_key = ? AND message_id = ? ORDER BY commit_order`)
    .all(source.session_key, message.origin.message_id);
  let order = Number(database.prepare("SELECT revision FROM sessions WHERE session_key = ?").get(session_key)?.revision);
  for (const row of rows) {
    const boundary = message.parts.find(part => part.part_id === row.response_part_id && part.sequence === row.response_end_sequence);
    if (Number(row.response_end_sequence) > 0 && !boundary) continue;
    const source_parts = database.prepare(`SELECT part_id, sequence FROM message_parts WHERE session_key = ?
      AND message_id = ? AND step_id = ? AND sequence <= ?`).all(source.session_key, message.origin.message_id, row.step_id, row.response_end_sequence);
    if (source_parts.some(part => !message.parts.some(retained => retained.part_id === part.part_id && retained.sequence === part.sequence))) continue;
    order += 1;
    database.prepare("UPDATE sessions SET revision = ? WHERE session_key = ?").run(order, session_key);
    commit_session_model_usage(database, session_key, message, { ...decode_usage(row), turn_id }, order, Number(row.response_end_sequence));
  }
}

/** 索引读取最近事实和当前 Session revision，同一短事务保持一致。 */
export function read_session_context_usage(owner: AgentSessionDatabase, session_id: string): SessionContextUsageState {
  return owner.read(database => {
    const record = new AgentSessionCatalog(owner).by_session_id(session_id);
    const row = database.prepare("SELECT * FROM session_model_usage WHERE session_key = ? ORDER BY commit_order DESC LIMIT 1").get(record.session_key);
    return { revision: record.revision, usage: row ? decode_usage(row) : null };
  });
}

/** 估算只能是有限、非负安全整数，且合计必须来自互斥七类。 */
function validate_source_estimate(value: unknown): asserts value is SessionContextSourceEstimate {
  if (!value || typeof value !== "object") throw new Error("session_model_source_estimate_invalid");
  const estimate = value as Record<string, unknown>;
  const keys = ["system", "tool_definitions", "conversation", "tool_calls", "tool_results", "attachments", "other"];
  const values = keys.map(key => estimate[key]);
  if (estimate.method !== "request_token_estimate"
    || [...values, estimate.total_tokens].some(token => !Number.isSafeInteger(token) || Number(token) < 0)
    || values.reduce<number>((total, token) => total + Number(token), 0) !== estimate.total_tokens) {
    throw new Error("session_model_source_estimate_invalid");
  }
}

/** SQL 映射为公开请求事实，不暴露内部外键。 */
function decode_usage(row: Record<string, unknown>): SessionContextUsage {
  const source_estimate = row.source_estimate == null ? undefined : JSON.parse(String(row.source_estimate));
  if (source_estimate !== undefined) validate_source_estimate(source_estimate);
  return { source: "provider_usage", commit_order: Number(row.commit_order), measured_at: Number(row.measured_at),
    turn_id: String(row.turn_id), step_id: String(row.step_id), request_id: String(row.request_id),
    model_id: String(row.model_id), ...(row.model_name === null ? {} : { model_name: String(row.model_name) }),
    context_window: row.context_window === null ? null : Number(row.context_window), input_tokens: Number(row.input_tokens),
    ...(row.cached_input_tokens === null ? {} : { cached_input_tokens: Number(row.cached_input_tokens) }),
    ...(row.output_tokens === null ? {} : { output_tokens: Number(row.output_tokens) }),
    ...(source_estimate === undefined ? {} : { source_estimate }) };
}
