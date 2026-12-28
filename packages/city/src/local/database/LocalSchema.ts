/**
 * Downcity 本地产品 Schema。
 *
 * Schema 属于本地产品数据模型；旧群成员转换只来自数据库，不从目录推断登记。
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

    CREATE TABLE IF NOT EXISTS agents (
      agent_id TEXT PRIMARY KEY NOT NULL,
      registered_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_deletion_commits (
      operation_id TEXT PRIMARY KEY NOT NULL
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

    CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT NOT NULL REFERENCES groups(group_id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL REFERENCES agents(agent_id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (group_id, agent_id)
    );
    CREATE INDEX IF NOT EXISTS group_members_agent_idx ON group_members(agent_id);

    CREATE TABLE IF NOT EXISTS group_import_members (
      group_id TEXT NOT NULL REFERENCES groups(group_id) ON DELETE CASCADE,
      agent_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (group_id, agent_id)
    );
  `);
  // 新旧数据根共用同一列定义；现有 Token 的 Agent 范围不隐含任何 City 操作。
  if (!database.prepare("SELECT 1 FROM pragma_table_info('city_tokens') WHERE name = 'permissions_json'").get()) {
    database.execute_script("ALTER TABLE city_tokens ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(permissions_json))");
  }
  if (!database.prepare("SELECT 1 FROM pragma_table_info('city_tokens') WHERE name = 'grants_json'").get()) {
    database.execute_script(`ALTER TABLE city_tokens ADD COLUMN grants_json TEXT NOT NULL
      DEFAULT '{"workspaces":[],"records":[]}' CHECK (json_valid(grants_json))`);
  }
  // 旧配置的成员只用于显式导入时恢复；未登记成员不进入当前 City。
  database.transaction(() => database.execute_script(`
    INSERT OR IGNORE INTO group_import_members (group_id, agent_id, position)
    SELECT g.group_id, j.value, j.key FROM groups g, json_each(g.config_json, '$.member_agent_ids') j
    WHERE j.type = 'text';
    INSERT OR IGNORE INTO group_members (group_id, agent_id, position)
    SELECT g.group_id, j.value, j.key FROM groups g, json_each(g.config_json, '$.member_agent_ids') j
    JOIN agents a ON a.agent_id = j.value WHERE j.type = 'text';
    DELETE FROM group_import_members WHERE agent_id IN (SELECT agent_id FROM group_members WHERE group_members.group_id = group_import_members.group_id);
    UPDATE groups SET config_json = json_remove(config_json, '$.member_agent_ids')
    WHERE json_type(config_json, '$.member_agent_ids') IS NOT NULL;
  `));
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
