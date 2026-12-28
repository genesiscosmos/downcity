/**
 * v18 → v19 单个 Agent 分区离线升级。调用方独占数据根，负责备份、根版本发布。
 * 启动和普通只读连接不调用此函数。每次只加载一个工具；任一异常连同 DDL 回滚。
 */
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as equal } from "node:util";
import { SESSION_METADATA_SQL, assert_agent_session_schema } from "./AgentSessionSchema.js";
import { STABLE_PART_UPDATE_SQL } from "./AgentSessionConstraints.js";
import { SESSION_INTERACTIONS_SQL, hydrate_interactions, store_interactions } from "./AgentSessionInteractions.js";
import { decode_tool_interactions, type SessionMessagePartRow } from "../SessionStorageCodec.js";

/** 校验数据库拥有者，并验证每个转换后的引用能还原完整历史。 */
export function migrate_agent_session_interactions(database: DatabaseSync, agent_id: string, now = Date.now()): void {
  database.exec("PRAGMA foreign_keys = ON; BEGIN EXCLUSIVE");
  try {
    const version = database.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 19) {
      assert_agent_session_schema(database, agent_id);
      database.exec("COMMIT");
      return;
    }
    if (version !== 18 || !database.prepare(`SELECT 1 FROM storage_metadata
      WHERE singleton_id = 1 AND agent_id = ? AND format_version = 18`).get(agent_id)) {
      throw new Error("session_interaction_migration_source_invalid");
    }
    database.exec(SESSION_INTERACTIONS_SQL);
    database.exec("DROP TRIGGER message_parts_stable_prefix_update");
    const next = database.prepare(`SELECT p.*, p.rowid AS cursor, m.turn_id, m.state, s.archived,
      m.origin_session_id, m.origin_message_id, m.origin_turn_id
      FROM message_parts p JOIN messages m USING(session_key, message_id) JOIN sessions s USING(session_key)
      WHERE p.rowid > ? AND p.type = 'tool' AND (json_type(p.content, '$.interactions') IS NOT NULL
        OR json_type(p.content, '$.interaction_ids') IS NOT NULL) ORDER BY p.rowid LIMIT 1`);
    const update = database.prepare("UPDATE message_parts SET content = ? WHERE rowid = ?");
    let cursor = -Number.MAX_SAFE_INTEGER;
    while (true) {
      const entry = next.get(cursor);
      if (!entry) break;
      cursor = Number(entry.cursor);
      const row = entry as unknown as SessionMessagePartRow;
      const content = JSON.parse(row.content);
      const items = decode_tool_interactions(content.interactions, row);
      // 多次分支后 origin 指向上一代消息，终态请求仍属于最初的轮次。保留原快照，
      // 同一工具的所有请求仍须属于同一轮次；待处理请求必须匹配当前消息。
      const copied_history = entry.state === "done" && entry.origin_session_id && entry.origin_message_id
        && entry.origin_turn_id && entry.turn_id && ["completed", "failed"].includes(content.state)
        && items.length > 0 && items.every(item => item.status !== "pending");
      const turn_id = copied_history ? items[0].request.turn_id : entry.turn_id as string | null;
      // 终止、归档或已离开等待点的旧请求不能重新授权；合法等待点交给启动恢复处理。
      if (entry.archived || entry.state !== "streaming" || content.state !== "waiting-user") {
        for (const item of items) {
          if (item.status === "pending") Object.assign(item, {
            status: "cancelled", cancel_reason: "runtime_interrupted", resolved_at: now,
          });
        }
      }
      row.content = JSON.stringify(content);
      store_interactions(database, Number(entry.session_key), turn_id, row);
      if (update.run(row.content, cursor).changes !== 1) throw new Error("session_interaction_migration_conflict");
      hydrate_interactions(database, Number(entry.session_key), [row]);
      if (!equal(content, JSON.parse(row.content))) throw new Error("session_interaction_migration_mismatch");
    }
    database.exec(STABLE_PART_UPDATE_SQL);
    database.exec(`CREATE TEMP TABLE metadata_v18 AS SELECT * FROM storage_metadata;
      DROP TABLE storage_metadata;
      ${SESSION_METADATA_SQL}
      INSERT INTO storage_metadata SELECT singleton_id, agent_id, 19, generation, cursor_secret, created_at,
        first_business_write_at FROM metadata_v18;
      DROP TABLE metadata_v18;
      PRAGMA user_version = 19;`);
    assert_agent_session_schema(database, agent_id);
    if (database.prepare("PRAGMA foreign_key_check").get() || database.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
      throw new Error("session_interaction_migration_integrity_failed");
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
