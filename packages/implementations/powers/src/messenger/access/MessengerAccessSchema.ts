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
export const MESSENGER_ACCESS_SCHEMA_VERSION = "5";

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

    CREATE TABLE IF NOT EXISTS bot_pairing (
      channel TEXT NOT NULL,
      issuer TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY(channel, issuer, subject_id)
    );
    CREATE INDEX IF NOT EXISTS bot_pairing_expiry ON bot_pairing(expires_at);
  `);

  const read_version = database.prepare("SELECT value FROM messenger_access_meta WHERE key='schema_version'");
  if (read_version.get()?.value === MESSENGER_ACCESS_SCHEMA_VERSION) return;
  database.exec("BEGIN IMMEDIATE");
  try {
    // 等待写锁期间其他连接可能已经完成迁移，持锁后重新确认版本。
    const version = read_version.get()?.value;
    if (version === MESSENGER_ACCESS_SCHEMA_VERSION) {
      database.exec("COMMIT");
      return;
    }
    if (version !== undefined && version !== "1" && version !== "2" && version !== "3" && version !== "4") {
      throw new Error("Unknown Messenger access schema");
    }
    if (version !== "4") database.exec(`
      CREATE TABLE bot_chat_policy (
        channel TEXT NOT NULL,
        issuer TEXT NOT NULL,
        owner_id TEXT,
        direct_mode TEXT NOT NULL CHECK (direct_mode IN ('owner','selected','everyone')),
        group_mode TEXT NOT NULL CHECK (group_mode IN ('disabled','owner','selected','everyone')),
        user_ids TEXT NOT NULL,
        PRIMARY KEY(channel, issuer)
      );
    `);
    // 独立授权只保留已允许的私聊用户，不能把群成员提升为私聊用户。
    if (version === "1") database.exec(`
      INSERT INTO bot_chat_policy(channel, issuer, direct_mode, group_mode, user_ids)
      SELECT channel, issuer, 'selected', 'disabled', json_group_array(subject_id)
      FROM messenger_access_principals JOIN messenger_access_grants USING (principal_id)
      WHERE scope='direct' AND effect='allow' GROUP BY channel, issuer
    `);
    // 打开过群聊的账号继承当时的用户范围；保留私聊绑定，不迁移群身份别名。
    if (version === "2" || version === "3") database.exec(`
      INSERT INTO bot_chat_policy(channel, issuer, owner_id, direct_mode, group_mode, user_ids)
      SELECT channel, issuer, owner_id, mode,
        CASE WHEN allow_groups=1 AND channel!='wechat' THEN mode ELSE 'disabled' END, user_ids
      FROM bot_access;
      DROP TABLE bot_access;
      DROP TABLE IF EXISTS qq_owner_groups;
    `);
    // 旧账号和新账号都默认不向决策模型发送群消息。
    database.exec("ALTER TABLE bot_chat_policy ADD COLUMN group_decision TEXT");
    database.prepare("INSERT OR REPLACE INTO messenger_access_meta VALUES ('schema_version', ?, ?)")
      .run(MESSENGER_ACCESS_SCHEMA_VERSION, new Date().toISOString());
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
