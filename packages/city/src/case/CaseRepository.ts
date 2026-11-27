/**
 * Case 领域存储查询与不变量。所有调用都处于调用方同步事务内。
 * 历史修订按 sequence 读取，不能用当前授权/观察重算过去的路由。
 */
import { createHash as create_hash, randomUUID as random_uuid } from "node:crypto";
import type { CaseTransaction } from "./types/CaseStore.js";
import type { CaseActor, CaseIdentity, CaseParticipant, CaseObservation, CasePlace, CasePlaceVersion, CaseRecord, CaseReference } from "./types/Case.js";

/** JSON 按字段名规范化；用于稳定操作摘要，不接受非 JSON 数值。 */
export function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

/** 对完整 UTF-8 字节计算摘要。 */
export function digest(value: string): string { return create_hash("sha256").update(value, "utf8").digest("hex"); }
/** UUID 由宿主生成，不由业务键或模型分配。 */
export function new_id(): string { return random_uuid(); }
/** 主体的稳定 Case 内键。 */
export function actor_key(actor: Pick<CaseActor, "kind" | "id">): string { return `${actor.kind}:${actor.id}`; }
/** 解析数据库领域载荷。 */
export function decode<T>(row: Record<string, unknown> | undefined): T | undefined { return row ? JSON.parse(String(row.data)) as T : undefined; }
/** 读取身份，不允许跨 Workspace 回落。 */
export function identity(tx: CaseTransaction, session_id: string, workspace_id?: string): CaseIdentity {
  const value = decode<CaseIdentity>(tx.get("SELECT data FROM case_sessions WHERE session_id = ?", session_id));
  if (!value || workspace_id && value.workspace_id !== workspace_id) throw new Error("case_not_found");
  return value;
}
/** 读取发生时的各主体最新参与修订。 */
export function participants(tx: CaseTransaction, session_id: string, sequence = Number.MAX_SAFE_INTEGER): CaseParticipant[] {
  return tx.all(`SELECT p.data FROM case_participants p WHERE p.session_id = ? AND p.sequence <= ?
    AND NOT EXISTS(SELECT 1 FROM case_participants n WHERE n.session_id = p.session_id AND n.participant_id = p.participant_id AND n.sequence <= ? AND n.revision > p.revision)`,
  session_id, sequence, sequence).map(row => decode<CaseParticipant>(row)!);
}
/** 在真实提交边界核对当前读权限、来源 Work 与活动参与。 */
export function authorize(tx: CaseTransaction, session_id: string, actor: CaseActor): CaseParticipant {
  const participant = participants(tx, session_id).find(item => item.participant_id === actor_key(actor));
  if (!participant || participant.state !== "active" || !participant.grant.read) throw new Error("case_permission_denied");
  if (actor.kind === "agent" && (!actor.work_id || participant.work_id !== actor.work_id)) throw new Error("case_work_binding_denied");
  return participant;
}
/** 管理能力不能由 Agent 或 supervisor 标签使用。 */
export function require_manager(participant: CaseParticipant, actor: CaseActor): void {
  if (actor.kind !== "human" || !participant.grant.manage) throw new Error("case_management_denied");
}
/** 当前 Place。 */
export function place(tx: CaseTransaction, session_id: string, place_id: string): CasePlace {
  const value = decode<CasePlace>(tx.get("SELECT data FROM case_places WHERE session_id = ? AND place_id = ?", session_id, place_id));
  if (!value) throw new Error("case_place_not_found");
  return value;
}
/** 读取同 Case 的不可变版本。 */
export function version(tx: CaseTransaction, session_id: string, version_id: string): CasePlaceVersion {
  const value = decode<CasePlaceVersion>(tx.get("SELECT data FROM case_place_versions WHERE session_id = ? AND version_id = ?", session_id, version_id));
  if (!value) throw new Error("case_version_not_found");
  return value;
}
/** 记录只在同 Case 内定位。 */
export function record(tx: CaseTransaction, session_id: string, record_id: string): CaseRecord {
  const value = decode<CaseRecord>(tx.get("SELECT data FROM case_records WHERE session_id = ? AND record_id = ?", session_id, record_id));
  if (!value) throw new Error("case_record_not_found");
  return value;
}
/** 当前或历史观察修订。 */
export function observations(tx: CaseTransaction, session_id: string, sequence = Number.MAX_SAFE_INTEGER): CaseObservation[] {
  return tx.all(`SELECT o.data FROM case_observations o WHERE o.session_id = ? AND o.sequence <= ?
    AND NOT EXISTS(SELECT 1 FROM case_observations n WHERE n.session_id = o.session_id AND n.observation_id = o.observation_id AND n.sequence <= ? AND n.revision > o.revision)`,
  session_id, sequence, sequence).map(row => decode<CaseObservation>(row)!);
}
/** 事实续读与 snapshot 使用同一个顺序。 */
export function records(tx: CaseTransaction, session_id: string, after = 0, limit = 1000): CaseRecord[] {
  return tx.all("SELECT data FROM case_records WHERE session_id = ? AND sequence > ? ORDER BY sequence LIMIT ?", session_id, after, limit).map(row => decode<CaseRecord>(row)!);
}
/** 输入边必须已存在且不能指向将来；新版本无法引用自身。 */
export function validate_refs(tx: CaseTransaction, session_id: string, refs: CaseReference[], before: number): void {
  if (refs.length > 100) throw new Error("case_reference_limit");
  for (const ref of refs) {
    if (!["used", "reviewed", "context", "related"].includes(ref.relation)) throw new Error("case_reference_invalid");
    const target = ref.kind === "version" ? version(tx, session_id, ref.id) : ref.kind === "record" ? record(tx, session_id, ref.id) : undefined;
    if (!target || target.sequence > before) throw new Error("case_reference_forward");
  }
}
/** Place 的写权限独立于加入和发言。 */
export function require_publisher(participant: CaseParticipant, place_id: string): void {
  if (!participant.grant.publish_places.some(id => id === "*" || id === place_id)) throw new Error("case_place_publish_denied");
}
/** 有界文本的 UTF-8 大小检查。 */
export function validate_text(text: string): void {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 256 * 1024) throw new Error("case_text_limit");
}
/** 追加事实并更新唯一身份；同一事务还保存命令回执与 Place 版本。 */
export function append_record(tx: CaseTransaction, state: CaseIdentity, value: CaseRecord): void {
  if (value.sequence !== state.sequence + 1) throw new Error("case_sequence_conflict");
  tx.run("INSERT INTO case_records(record_id, session_id, sequence, data) VALUES (?, ?, ?, ?)", value.record_id, state.session_id, value.sequence, canonical(value));
  const next = { ...state, sequence: value.sequence };
  if (tx.run("UPDATE case_sessions SET sequence = ?, data = ? WHERE session_id = ? AND sequence = ?", next.sequence, canonical(next), state.session_id, state.sequence) !== 1) throw new Error("case_sequence_conflict");
}
