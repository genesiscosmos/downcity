/** 离线改名只触及框架字段，保留正文、工具结果、Hook 输入和业务记录。 */
import { DatabaseSync } from "node:sqlite";

/** 版本和授权绑定源码，不能通过改写源码继承。 */
export function check_catalog(value) {
  if (!Array.isArray(value.versions) || value.versions.length) throw new Error("generated_projects_require_review");
}

/** 只转换规则入口；下游 action.input 由各个 Block 定义。 */
export function convert_hooks(records) {
  let changed = false;
  for (const { rule } of records) {
    const target = rule.action;
    if (typeof target !== "object" || !Object.hasOwn(target, "power")) continue;
    if (Object.hasOwn(target, "block")) throw new Error("conflicting_hook_target");
    target.block = target.power;
    delete target.power;
    changed = true;
  }
  return changed;
}

/** 只改通知信封，保留稳定 ID、已读状态、正文以及业务 route。 */
export function convert_notifications(rows) {
  for (const row of rows) {
    const target = row.target;
    if (typeof row.power_id !== "string" || Object.hasOwn(row, "block_id")) throw new Error("invalid_notification_source");
    row.block_id = row.power_id;
    delete row.power_id;
    if (row.source_kind === "power") row.source_kind = "block";
    if (target.kind !== "power") continue;
    if (typeof target.power_id !== "string" || Object.hasOwn(target, "block_id")) throw new Error("invalid_notification_target");
    target.kind = "block";
    target.block_id = target.power_id;
    delete target.power_id;
  }
  return rows;
}

/** 本地比较交换以递归排序后的 JSON 为准。 */
function encode_record(value) {
  return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

function convert_city(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='downcity_records'").get()) return;
  const rows = db.prepare(`SELECT scope_id, collection, record_key, payload FROM downcity_records
    WHERE (collection='hooks' AND record_key='rules') OR (collection='generated' AND record_key='catalog')`).all();
  for (const row of rows) {
    if (row.collection === "generated" && row.scope_id === JSON.stringify(["city", "city", "generated"])) {
      check_catalog(JSON.parse(row.payload));
    }
    const scope = JSON.parse(row.scope_id);
    if (row.collection !== "hooks" || scope.length !== 4 || scope[0] !== "city" || scope[1] !== "agents" || scope[3] !== "hooks") continue;
    const records = JSON.parse(row.payload);
    if (convert_hooks(records)) db.prepare(`UPDATE downcity_records SET payload=?
      WHERE scope_id=? AND collection=? AND record_key=?`).run(encode_record(records), row.scope_id, row.collection, row.record_key);
  }
}

/** 旧版本先逐版迁移。用固定 JSON 路径，避免 JS 解析并重写业务数字。 */
function convert_sessions(db, agent_id) {
  if (db.prepare("PRAGMA user_version").get().user_version !== 18) throw new Error("session_v18_required");
  const metadata = db.prepare("SELECT agent_id,format_version FROM storage_metadata WHERE singleton_id=1").get();
  if (metadata?.agent_id !== agent_id || metadata.format_version !== 18) throw new Error("session_identity_mismatch");
  // v18 禁止更新稳定消息片段。仅在副本的同一事务内转换框架字段并恢复原触发器。
  const guard = db.prepare(`SELECT sql FROM sqlite_schema WHERE type='trigger' AND tbl_name='message_parts'
    AND name='message_parts_stable_prefix_update'`).get();
  if (!guard?.sql) throw new Error("session_stable_guard_missing");
  db.exec("DROP TRIGGER message_parts_stable_prefix_update");
  for (const [table, field, filter, before, after] of [
    ["messages", "meta", "role='user'", "$.powers", "$.blocks"],
    ["message_parts", "content", "type='input'", "$.meta.powers", "$.meta.blocks"],
    ["message_parts", "content", "type='view'", "$.power_id", "$.block_id"],
  ]) {
    const where = `${filter} AND json_type(${field}, '${before}') IS NOT NULL`;
    if (db.prepare(`SELECT 1 FROM ${table} WHERE ${where} AND json_type(${field}, '${after}') IS NOT NULL LIMIT 1`).get()) {
      throw new Error("conflicting_session_fields");
    }
    db.exec(`UPDATE ${table} SET ${field}=json_remove(json_set(${field}, '${after}', ${field} -> '${before}'), '${before}') WHERE ${where}`);
  }
  db.prepare(guard.sql).run();
}

/** 仅操作副本，单库事务失败时随连接关闭回滚。 */
export function convert_database(filename, agent_id) {
  const db = new DatabaseSync(filename);
  try {
    db.exec("BEGIN IMMEDIATE");
    if (agent_id === undefined) convert_city(db);
    else convert_sessions(db, agent_id);
    if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("database_check_failed");
    db.exec("COMMIT");
  } finally { db.close(); }
}
