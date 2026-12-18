/**
 * Messenger Access SQLite Schema。
 *
 * 关键点（中文）
 * - 所有表保存 Messenger Power 的准入数据，并通过 issuer 隔离 Bot Account。
 * - 不保存 Bot Token、App Secret 或消息正文。
 * - WAL 与 busy_timeout 保证 Connector runtime 和 Desktop 可以并发读写。
 */

import type { DatabaseSync } from "node:sqlite";

/** 当前 Messenger Access Schema 版本。 */
export const MESSENGER_ACCESS_SCHEMA_VERSION = "2";

/**
 * 初始化 Messenger Access Schema。
 */
export function ensure_messenger_access_schema(database: DatabaseSync): void {
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA foreign_keys = ON;");
  database.exec("PRAGMA busy_timeout = 5000;");

  database.exec(`
    CREATE TABLE IF NOT EXISTS messenger_access_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messenger_access_principals (
      principal_id TEXT PRIMARY KEY NOT NULL,
      channel TEXT NOT NULL,
      issuer TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      display_name TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_chat_id TEXT,
      last_chat_type TEXT,
      UNIQUE (channel, issuer, subject_id)
    );

    CREATE TABLE IF NOT EXISTS bot_access (
      channel TEXT NOT NULL,
      issuer TEXT NOT NULL,
      owner_id TEXT,
      mode TEXT NOT NULL CHECK (mode IN ('owner','selected','everyone')),
      user_ids TEXT NOT NULL,
      allow_groups INTEGER NOT NULL,
      PRIMARY KEY(channel, issuer)
    );
    CREATE TABLE IF NOT EXISTS bot_pairing (
      channel TEXT NOT NULL,
      issuer TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY(channel, issuer, subject_id)
    );
    CREATE TABLE IF NOT EXISTS qq_owner_groups (
      issuer TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      display_name TEXT,
      reference TEXT UNIQUE,
      expires_at INTEGER,
      CHECK ((reference IS NULL) = (expires_at IS NULL)),
      PRIMARY KEY (issuer, chat_id, member_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS qq_single_group_owner
      ON qq_owner_groups(issuer, chat_id) WHERE reference IS NULL;
    CREATE INDEX IF NOT EXISTS bot_pairing_expiry ON bot_pairing(expires_at);
  `);

  // 只迁移已允许的私聊用户。不能从旧授权推断本人，也不能把群成员提升为私聊用户。
  const version = database.prepare("SELECT value FROM messenger_access_meta WHERE key='schema_version'").get()?.value;
  if (version === MESSENGER_ACCESS_SCHEMA_VERSION) return;
  if (version !== undefined && version !== "1") throw new Error("Unknown Messenger access schema");
  database.exec("BEGIN IMMEDIATE");
  try {
    if (version === "1") database.exec(`
      INSERT OR IGNORE INTO bot_access(channel, issuer, mode, user_ids, allow_groups)
      SELECT channel, issuer, 'selected', json_group_array(subject_id), 0
      FROM messenger_access_principals JOIN messenger_access_grants USING (principal_id)
      WHERE scope='direct' AND effect='allow' GROUP BY channel, issuer
    `);
    database.prepare("INSERT OR REPLACE INTO messenger_access_meta VALUES ('schema_version', ?, ?)")
      .run(MESSENGER_ACCESS_SCHEMA_VERSION, new Date().toISOString());
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
