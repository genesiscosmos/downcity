/**
 * Case schema v1：共享事实、不可变文本与每接收端收件共库提交。
 * 只创建当前表，不搬迁旧 Group/Session 数据。JSON 是领域载荷，身份、路由、顺序和唯一性由 SQL 约束。
 */
import type { LocalDatabase } from "./LocalDatabase.js";

/** 必须由显式可写宿主在已取得 root 租约后调用。 */
export function ensure_case_schema(database: LocalDatabase): void {
  database.transaction(() => {
    const present = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'case_%'").all();
    if (present.length) { assert_case_schema(database); return; }
    database.execute_script(`
    CREATE TABLE case_storage_metadata (format_version INTEGER PRIMARY KEY CHECK(format_version = 1));
    INSERT INTO case_storage_metadata(format_version) VALUES (1);
    CREATE TABLE IF NOT EXISTS case_sessions (
      session_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
    );
    CREATE INDEX IF NOT EXISTS case_workspace_idx ON case_sessions(workspace_id);
    CREATE TABLE IF NOT EXISTS case_records (
      record_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES case_sessions(session_id),
      sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), UNIQUE(session_id, sequence)
    );
    CREATE TABLE IF NOT EXISTS case_participants (
      session_id TEXT NOT NULL REFERENCES case_sessions(session_id), participant_id TEXT NOT NULL,
      revision INTEGER NOT NULL, sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
      PRIMARY KEY(session_id, participant_id, revision)
    );
    CREATE TABLE IF NOT EXISTS case_places (
      session_id TEXT NOT NULL REFERENCES case_sessions(session_id), place_id TEXT NOT NULL,
      name TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
      PRIMARY KEY(session_id, place_id), UNIQUE(session_id, name)
    );
    CREATE TABLE IF NOT EXISTS case_place_versions (
      session_id TEXT NOT NULL, version_id TEXT NOT NULL, place_id TEXT NOT NULL,
      sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
      PRIMARY KEY(session_id, version_id), FOREIGN KEY(session_id, place_id) REFERENCES case_places(session_id, place_id)
    );
    CREATE TABLE IF NOT EXISTS case_observations (
      session_id TEXT NOT NULL REFERENCES case_sessions(session_id), observation_id TEXT NOT NULL,
      revision INTEGER NOT NULL, sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
      PRIMARY KEY(session_id, observation_id, revision)
    );
    CREATE TABLE IF NOT EXISTS case_operations (
      workspace_id TEXT NOT NULL, actor_id TEXT NOT NULL, operation_key TEXT NOT NULL,
      digest TEXT NOT NULL, receipt TEXT NOT NULL CHECK(json_valid(receipt)),
      PRIMARY KEY(workspace_id, actor_id, operation_key)
    );
    CREATE TABLE IF NOT EXISTS case_delivery_progress (
      session_id TEXT PRIMARY KEY REFERENCES case_sessions(session_id), cursor INTEGER NOT NULL DEFAULT 0,
      generation INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS case_deliveries (
      delivery_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES case_sessions(session_id),
      record_id TEXT NOT NULL REFERENCES case_records(record_id), participant_id TEXT NOT NULL,
      generation INTEGER NOT NULL, status TEXT NOT NULL, fence INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL CHECK(json_valid(data)),
      UNIQUE(session_id, record_id, participant_id, generation)
    );
    CREATE INDEX IF NOT EXISTS case_inbox_idx ON case_deliveries(session_id, participant_id, status);
    CREATE TRIGGER IF NOT EXISTS case_records_immutable BEFORE UPDATE ON case_records BEGIN SELECT RAISE(ABORT, 'case_record_immutable'); END;
    CREATE TRIGGER IF NOT EXISTS case_versions_immutable BEFORE UPDATE ON case_place_versions BEGIN SELECT RAISE(ABORT, 'case_version_immutable'); END;
    CREATE TRIGGER IF NOT EXISTS case_participants_append_only BEFORE UPDATE ON case_participants BEGIN SELECT RAISE(ABORT, 'case_participant_immutable'); END;
    CREATE TRIGGER IF NOT EXISTS case_observations_append_only BEFORE UPDATE ON case_observations BEGIN SELECT RAISE(ABORT, 'case_observation_immutable'); END;
    `);
    assert_case_schema(database);
  });
}

/** 只读门禁不修复缺失、部分安装或未知版本；只能由受信宿主显式处理。 */
export function assert_case_schema(database: LocalDatabase): void {
  const expected = {
    case_storage_metadata: ["format_version"], case_sessions: ["session_id", "workspace_id", "sequence", "data"],
    case_records: ["record_id", "session_id", "sequence", "data"],
    case_participants: ["session_id", "participant_id", "revision", "sequence", "data"],
    case_places: ["session_id", "place_id", "name", "revision", "data"],
    case_place_versions: ["session_id", "version_id", "place_id", "sequence", "data"],
    case_observations: ["session_id", "observation_id", "revision", "sequence", "data"],
    case_operations: ["workspace_id", "actor_id", "operation_key", "digest", "receipt"],
    case_delivery_progress: ["session_id", "cursor", "generation"],
    case_deliveries: ["delivery_id", "session_id", "record_id", "participant_id", "generation", "status", "fence", "lease_until", "data"],
  };
  for (const [table, columns] of Object.entries(expected)) {
    const actual = database.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name));
    if (actual.length !== columns.length || columns.some(column => !actual.includes(column))) throw new Error("case_schema_incompatible: explicit schema installation required");
  }
  const metadata = database.prepare("SELECT format_version FROM case_storage_metadata").all();
  if (metadata.length !== 1 || metadata[0]?.format_version !== 1) throw new Error("case_schema_version_unsupported");
}
