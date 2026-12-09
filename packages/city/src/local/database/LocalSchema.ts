/**
 * Downcity 本地产品 Schema。
 *
 * Schema 属于本地产品数据模型，不属于数据库 Adapter。这里仅按当前版本建表，
 * 不识别或迁移历史结构。
 */
import type { LocalDatabase } from "@/local/database/LocalDatabase.js";

/** 初始化当前版本的本地产品表。 */
export function ensure_local_schema(database: LocalDatabase): void {
  ensure_local_settings_schema(database);
  database.execute_script(`
    CREATE TABLE IF NOT EXISTS local_user (
      user_id TEXT PRIMARY KEY NOT NULL CHECK (user_id = 'local'),
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS city_tokens (
      token_id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      all_agents INTEGER NOT NULL CHECK (all_agents IN (0, 1)),
      agent_ids_json TEXT NOT NULL CHECK (json_valid(agent_ids_json)),
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      workspace_id TEXT PRIMARY KEY NOT NULL,
      workspace_path TEXT UNIQUE NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspaces_updated_at_idx
    ON workspaces(updated_at);

    CREATE TABLE IF NOT EXISTS groups (
      group_id TEXT PRIMARY KEY NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS groups_updated_at_idx
    ON groups(updated_at);
  `);
}

/** 仅初始化平台设置表，供不装配 City 业务资源的管理工具使用。 */
export function ensure_local_settings_schema(database: LocalDatabase): void {
  database.execute_script(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}
