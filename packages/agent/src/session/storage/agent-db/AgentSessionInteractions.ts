/** Interaction Block 的 Agent 分区。Tool 持久化有序 ID；交互与消息使用同一事务。 */
import { isDeepStrictEqual as equal } from "node:util";
import type { SessionAgentInteraction } from "@downcity/type";
import type { SessionSql } from "@/types/store/SessionSql.js";
import { decode_tool_interactions, type SessionMessagePartRow } from "../SessionStorageCodec.js";

/** 会话内唯一，允许其他会话复制历史；外键在消息事务提交时校验。 */
export const SESSION_INTERACTIONS_SQL = `
CREATE TABLE session_interactions (
  session_key INTEGER NOT NULL,
  part_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  interaction_id TEXT NOT NULL CHECK (length(trim(interaction_id)) > 0),
  turn_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  status TEXT GENERATED ALWAYS AS (json_extract(snapshot, '$.status')) STORED NOT NULL
    CHECK (status IN ('pending','resolved','denied','cancelled','failed')),
  PRIMARY KEY (session_key, interaction_id),
  UNIQUE (session_key, part_id, position),
  FOREIGN KEY (session_key, part_id) REFERENCES message_parts(session_key, part_id)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CHECK (interaction_id IS json_extract(snapshot, '$.interaction_id')
    AND interaction_id IS json_extract(snapshot, '$.request.interaction_id')
    AND turn_id IS json_extract(snapshot, '$.request.turn_id')
    AND tool_call_id IS json_extract(snapshot, '$.request.source.tool_call_id'))
) STRICT;
CREATE INDEX session_interactions_id ON session_interactions(interaction_id);
CREATE INDEX session_interactions_pending ON session_interactions(session_key, turn_id) WHERE status = 'pending';
CREATE TRIGGER session_interactions_guard BEFORE UPDATE ON session_interactions
WHEN OLD.status <> 'pending' OR NEW.session_key <> OLD.session_key OR NEW.part_id <> OLD.part_id
  OR NEW.position <> OLD.position OR NEW.interaction_id <> OLD.interaction_id
  OR json_extract(NEW.snapshot, '$.request') IS NOT json_extract(OLD.snapshot, '$.request')
BEGIN SELECT RAISE(ABORT, 'session_interaction_immutable'); END;
`;

/** 保留已有 ID 和顺序，相同终态重放不触发 UPDATE。 */
export function store_interactions(database: SessionSql, session_key: number, turn_id: string | null | undefined,
  row: SessionMessagePartRow): void {
  if (row.type !== "tool") return;
  const content = JSON.parse(row.content);
  if ("interaction_ids" in content) throw new Error("session_interaction_reference_invalid");
  const items = content.interactions === undefined ? [] : decode_tool_interactions(content.interactions, row);
  const existing = database.prepare(`SELECT snapshot FROM session_interactions
    WHERE session_key = ? AND part_id = ? ORDER BY position`).all(session_key, row.part_id);
  if (existing.length > items.length) throw new Error("session_interaction_missing");
  for (const [position, item] of items.entries()) {
    const request = item.request;
    if (!turn_id || request.turn_id !== turn_id || request.source.tool_call_id !== content.tool_call_id
      || request.interaction_id !== item.interaction_id || request.type !== item.interaction_type
      || (item.response && item.response.type !== request.type)) throw new Error("session_interaction_source_conflict");
    const previous = existing[position];
    if (!previous) {
      const result = database.prepare(`INSERT INTO session_interactions
        (session_key, part_id, position, interaction_id, turn_id, tool_call_id, snapshot)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_key, interaction_id) DO NOTHING`)
        .run(session_key, row.part_id, position, item.interaction_id, turn_id, content.tool_call_id, JSON.stringify(item));
      if (result.changes !== 1) throw new Error("session_interaction_source_conflict");
      continue;
    }
    const old = JSON.parse(String(previous.snapshot)) as SessionAgentInteraction;
    if (equal(old, item)) continue;
    if (!equal(old.request, request)) throw new Error("session_interaction_source_conflict");
    if (old.status !== "pending" || item.status === "pending") throw new Error("session_interaction_immutable");
    database.prepare(`UPDATE session_interactions SET snapshot = ? WHERE session_key = ? AND interaction_id = ?`)
      .run(JSON.stringify({ ...item, request: old.request }), session_key, item.interaction_id);
  }
  if (content.interactions !== undefined) {
    delete content.interactions;
    content.interaction_ids = items.map(item => item.interaction_id);
    row.content = JSON.stringify(content);
  }
}

/** 每批 Part 一次索引查询，按原位置恢复，拒绝错位或悬空引用。 */
export function hydrate_interactions(database: SessionSql, session_key: number, rows: readonly SessionMessagePartRow[]): void {
  const tools = rows.filter(row => row.type === "tool" && row.content.includes('"interaction_ids"'));
  if (!tools.length) return;
  const groups = new Map<string, SessionAgentInteraction[]>();
  for (const entry of database.prepare(`SELECT part_id, snapshot FROM session_interactions
    WHERE session_key = ? AND part_id IN (SELECT value FROM json_each(?)) ORDER BY part_id, position`)
    .iterate(session_key, JSON.stringify(tools.map(row => row.part_id)))) {
    const key = String(entry.part_id);
    const items = groups.get(key) ?? [];
    items.push(JSON.parse(String(entry.snapshot)));
    groups.set(key, items);
  }
  for (const row of tools) {
    const content = JSON.parse(row.content);
    if (!("interaction_ids" in content)) continue;
    const items = groups.get(row.part_id) ?? [];
    if (!equal(content.interaction_ids, items.map(item => item.interaction_id))
      || items.some(item => item.request.source.tool_call_id !== content.tool_call_id)) {
      throw new Error("session_interaction_reference_invalid");
    }
    delete content.interaction_ids;
    content.interactions = items;
    row.content = JSON.stringify(content);
  }
}
