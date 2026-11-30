/** 修正误导入Work的Chat：独占根、备份、核对原生正文后事务移除重复记录，原Chat不写入。 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { isDeepStrictEqual as is_deep_strict_equal, parseArgs as parse_args } from "node:util";
import { pathToFileURL as path_to_file_url } from "node:url";
import { RootLease, resolve_resource_root } from "../packages/city/bin/local/resources/RootLease.js";
import { assert_work_schema } from "../packages/agent/bin/work/storage/WorkSchema.js";
import { decode_session_message } from "../packages/agent/bin/session/storage/SessionStorageCodec.js";
import { fingerprint } from "./lib/work-history/sources.mjs";
import { file_hash } from "./lib/work-history/attachments.mjs";

/** 只允许回退已知附件路径重写，其余消息字段必须完全一致。 */
function original_attachments(value, replacements) {
  if (Array.isArray(value)) return value.map(item => original_attachments(item, replacements));
  if (!value || typeof value !== "object") return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, original_attachments(child, replacements)]));
  if (result.type === "file" && replacements.has(result.url)) result.url = replacements.get(result.url);
  return result;
}

/** 同一事务检查整个修正集合；任何运行、新增消息或跨Work关系都拒绝删除。 */
export function restore_chat_records(database, root_path, conversion) {
  const candidates = database.prepare(`SELECT s.body,b.*,w.historical FROM legacy_sources s
    JOIN branches b ON b.branch_id=s.branch_id JOIN works w ON w.work_id=b.work_id
    WHERE s.source_key LIKE 'session:%' AND json_extract(s.body,'$.session.type')='chat'`).all();
  let messages = 0;
  database.exec("BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON;");
  try {
    for (const branch of candidates) {
      if (branch.historical !== 1 || branch.state !== "paused" || branch.generation !== 1 || JSON.parse(branch.grant_json).execute
        || database.prepare("SELECT count(*) n FROM branches WHERE work_id=?").get(branch.work_id).n !== 1) throw new Error("chat_restore_work_changed");
      // 误转换只生成这五种事实；额外执行或协作事实需要人工审阅，不能丢弃。
      for (const table of database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
        if (["works", "branches", "messages", "branch_messages", "events", "legacy_sources"].includes(table.name)) continue;
        const fields = database.prepare(`PRAGMA table_info(${table.name})`).all().map(column => column.name)
          .filter(name => ["work_id", "branch_id", "source_branch_id", "target_branch_id", "owner_branch_id"].includes(name));
        if (fields.length && database.prepare(`SELECT 1 FROM ${table.name} WHERE ${fields.map(name => `${name}=?`).join(" OR ")} LIMIT 1`)
          .get(...fields.map(name => name === "work_id" ? branch.work_id : branch.branch_id))) throw new Error("chat_restore_execution_or_relation_exists");
      }
      if (database.prepare("SELECT 1 FROM events WHERE work_id=? AND kind NOT IN ('user_message','agent_message') LIMIT 1").get(branch.work_id)) throw new Error("chat_restore_events_changed");
      const original_path = path.join(root_path, "agents", encodeURIComponent(branch.agent_id), "sessions.db");
      const source = new DatabaseSync(original_path, { readOnly: true });
      try {
        const native = source.prepare("SELECT * FROM sessions WHERE session_id=? AND type='chat'").get(branch.branch_id);
        if (!native) throw new Error("chat_restore_native_missing");
        const replacements = new Map();
        for (const attachment of conversion.attachments ?? []) if (attachment.work_id === branch.work_id) {
          const from = path.join(root_path, attachment.source); const target = path.join(root_path, "works", attachment.target);
          if (file_hash(from) !== attachment.sha256 || file_hash(target) !== attachment.sha256) throw new Error("chat_restore_attachment_changed");
          replacements.set(target, from);
        }
        const original = source.prepare("SELECT * FROM messages WHERE session_key=? ORDER BY sequence").all(native.session_key);
        const imported = database.prepare("SELECT m.body FROM branch_messages b JOIN messages m USING(message_id) WHERE b.branch_id=? ORDER BY b.position").all(branch.branch_id);
        if (original.length !== imported.length) throw new Error("chat_restore_message_count_changed");
        for (let index = 0; index < original.length; index++) {
          const row = original[index];
          const parts = source.prepare("SELECT * FROM message_parts WHERE session_key=? AND message_id=? ORDER BY sequence").all(native.session_key, row.message_id);
          const message = decode_session_message(row, parts, native.session_id);
          if (!is_deep_strict_equal(message, original_attachments(JSON.parse(imported[index].body), replacements))) throw new Error("chat_restore_message_changed");
        }
        messages += original.length;
      } finally { source.close(); }
      // 来源审计仍保留，清空其Work外键；附件副本暂留，避免清理超出已核对范围。
      database.prepare("UPDATE legacy_sources SET work_id=NULL,branch_id=NULL WHERE work_id=? OR branch_id=?").run(branch.work_id, branch.branch_id);
      database.prepare("DELETE FROM events WHERE work_id=?").run(branch.work_id);
      database.prepare("DELETE FROM branch_messages WHERE branch_id=?").run(branch.branch_id);
      database.prepare("DELETE FROM messages WHERE work_id=?").run(branch.work_id);
      database.prepare("DELETE FROM branches WHERE branch_id=?").run(branch.branch_id);
      database.prepare("DELETE FROM works WHERE work_id=?").run(branch.work_id);
    }
    if (database.prepare("PRAGMA foreign_key_check").all().length) throw new Error("chat_restore_foreign_key_failed");
    database.exec("COMMIT");
    return { chats: candidates.length, messages };
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

/** 默认仅生成待审阅副本；apply显式发布已经完整核对的事务。 */
export async function restore_native_chats(root_input, options = {}) {
  const root_path = resolve_resource_root(root_input);
  const lease = RootLease.acquire_write(root_path);
  let database;
  try {
    const filename = path.join(root_path, "works", "sessions.db");
    const published = JSON.parse(fs.readFileSync(path.join(root_path, "works", "conversion-receipt.json"), "utf8"));
    const conversion = JSON.parse(fs.readFileSync(path.join(published.batch, "receipt.json"), "utf8"));
    if (conversion.root_path !== root_path || conversion.status !== "converted") throw new Error("chat_restore_conversion_receipt_invalid");
    const parent = options.batch_parent ?? path.join(path.dirname(root_path), ".downcity-migration");
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const batch = fs.mkdtempSync(path.join(parent, "restore-chat-"));
    database = new DatabaseSync(filename); database.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0;"); assert_work_schema(database);
    const backup_path = path.join(batch, "sessions.db");
    await backup(database, backup_path); fs.chmodSync(backup_path, 0o600);
    const before = fingerprint(filename);
    if (fingerprint(backup_path) !== before) throw new Error("chat_restore_backup_mismatch");
    const stage_path = path.join(batch, "verified-sessions.db");
    if (!options.apply) fs.copyFileSync(backup_path, stage_path, fs.constants.COPYFILE_EXCL);
    const target = options.apply ? database : new DatabaseSync(stage_path);
    let result;
    try { result = restore_chat_records(target, root_path, conversion); }
    finally { if (target !== database) target.close(); }
    const receipt = { status: options.apply ? "restored" : "verified", root_path, batch, before, ...result };
    fs.writeFileSync(path.join(batch, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    return receipt;
  } finally { database?.close(); lease.release(); }
}

if (process.argv[1] && import.meta.url === path_to_file_url(path.resolve(process.argv[1])).href) {
  const { values } = parse_args({ options: { root: { type: "string" }, apply: { type: "boolean", default: false } } });
  try { console.log(JSON.stringify(await restore_native_chats(values.root, values), null, 2)); }
  catch (error) { console.error(`chat_restore_failed: ${error.message}`); process.exitCode = 1; }
}
