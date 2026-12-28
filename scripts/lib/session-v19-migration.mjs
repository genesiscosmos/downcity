/**
 * v18→v19 显式离线批次。预检在 SQLite 自动删除的临时库演练同一单库迁移；
 * 发布从原始备份独立转换，逐库核对预检摘要，再由共享批次协议切换根标记。
 */
import { DatabaseSync, backup } from "node:sqlite";
import { chmodSync as chmod_sync } from "node:fs";
import { create_version_migration } from "./session-version-migration.mjs";
import { content_digest, validate_history } from "./session-turn-finished-conversion.mjs";
import { database_fingerprint, open_source, row_writer, schema_descriptor } from "./session-v9-database.mjs";
import { assert_protocol_database } from "./session-v10-proof.mjs";
import { fail, quote_identifier } from "./session-v7-database.mjs";
import { exists } from "./session-v8-files.mjs";

/** v18 发行期间存在两种配置表。仅接受已知的额外列，且必须没有历史值。 */
const configuration = /CREATE TABLE session_configuration \([\s\S]*?\n\) STRICT;/u;
function source_protocol(source, agent_id, historical, runtime) {
  const legacy = source.prepare("PRAGMA table_info(session_configuration)").all().some(row => row.name === "system_snapshot");
  const schema = historical.AGENT_SESSION_SCHEMA_SQL;
  const protocol = { ...historical, AGENT_SESSION_SCHEMA_SQL: legacy
    ? schema.replace(configuration, sql => sql.replace("\n) STRICT;", ",\n  system_snapshot TEXT\n) STRICT;")) : schema };
  assert_protocol_database(source, agent_id, protocol);
  if (legacy && source.prepare("SELECT 1 FROM session_configuration WHERE system_snapshot IS NOT NULL LIMIT 1").get()) {
    fail("session_system_snapshot_not_empty");
  }
  // v18 的交互仍内嵌在 Tool 中，正式消息解码器可验证三代披露预算和结果引用。
  validate_history(source, { ...historical, decode_session_message: runtime.decode_session_message });
  return protocol;
}

/** 从当前只读快照逐行复制，不重新打开源文件或执行源库提供的 DDL。 */
function copy_snapshot(source, scratch, historical) {
  scratch.exec("PRAGMA foreign_keys=OFF; BEGIN;");
  scratch.exec(historical.AGENT_SESSION_SCHEMA_SQL);
  const schema = schema_descriptor(scratch);
  const triggers = schema.filter(item => item.type === "trigger");
  for (const { name } of triggers) scratch.exec(`DROP TRIGGER ${quote_identifier(name)}`);
  for (const { name } of schema.filter(item => item.type === "table")) {
    let write;
    for (const row of source.prepare(`SELECT * FROM ${quote_identifier(name)}`).iterate()) {
      write ??= row_writer(scratch, name, row);
      write(row);
    }
  }
  for (const { sql } of triggers) scratch.exec(sql);
  scratch.exec("PRAGMA user_version=18; COMMIT;");
  if (database_fingerprint(scratch) !== database_fingerprint(source)) fail("session_snapshot_mismatch");
}

/** 关闭不可恢复请求的时间由预检冻结，重试不能改变历史。 */
function upgrade(database, agent_id, runtime, planned_at) {
  if (database.prepare("PRAGMA table_info(session_configuration)").all().some(row => row.name === "system_snapshot")) {
    // 只重建临时库或备份副本，使用目标 DDL 保持结构校验一致。
    const [ddl] = runtime.AGENT_SESSION_SCHEMA_SQL.match(configuration);
    database.exec(`BEGIN;
      CREATE TEMP TABLE old_configuration AS SELECT session_key, execution_profile FROM session_configuration;
      DROP TABLE session_configuration;
      ${ddl}
      INSERT INTO session_configuration(session_key, execution_profile) SELECT * FROM old_configuration;
      DROP TABLE old_configuration;
      COMMIT;`);
  }
  runtime.migrate_agent_session_interactions(database, agent_id, planned_at);
  assert_protocol_database(database, agent_id, runtime);
  validate_history(database, runtime);
  return content_digest(database);
}

/** 对完整来源和所有消息做预检，报告只保留数量、计划时间及摘要。 */
function inspect_database(source, agent_id, historical, runtime) {
  const protocol = source_protocol(source, agent_id, historical, runtime);
  const scratch = new DatabaseSync("");
  try {
    copy_snapshot(source, scratch, protocol);
    const planned_at = Date.now();
    const content_sha256 = upgrade(scratch, agent_id, runtime, planned_at);
    const counts = Object.fromEntries(["sessions", "messages", "message_parts", "archive_operations", "session_interactions"]
      .map(table => [table, scratch.prepare(`SELECT COUNT(*) AS total FROM ${quote_identifier(table)}`).get().total]));
    return { ...counts, planned_at, content_sha256, source_fingerprint: database_fingerprint(source) };
  } finally { scratch.close(); }
}

/** 使用 SQLite 在线备份 API 复制已冻结的离线备份，避免遗漏 WAL 页。 */
async function convert_database(source_path, target_path, agent_id, historical, runtime, proof) {
  if (exists(target_path)) fail("conversion_target_already_exists");
  const source = open_source(source_path);
  try {
    source_protocol(source, agent_id, historical, runtime);
    if (database_fingerprint(source) !== proof.source_fingerprint) fail("conversion_plan_changed_since_preflight");
    await backup(source, target_path);
  } finally { source.close(); }
  chmod_sync(target_path, 0o600);
  const target = new DatabaseSync(target_path);
  try {
    if (upgrade(target, agent_id, runtime, proof.planned_at) !== proof.content_sha256) fail("converted_business_content_mismatch");
    target.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;");
  } finally { target.close(); }
}

export const { preflight, plan_batch, migrate, read_manifest, verify_batch, restore_batch } = create_version_migration({
  source_schema: 18, target_schema: 19, migration_policy: "session-interactions-v19",
  content_digest, inspect_database, convert_database,
});
