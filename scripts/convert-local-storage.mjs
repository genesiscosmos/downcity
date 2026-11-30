/**
 * 显式离线转换旧本地配置库：完整备份并验证副本后，仅事务更新格式标识。
 * 所有表、索引和历史记录原样保留；不转换 Agent/Case 历史为 Workspace Work。
 * 运行前需构建 City。根租约和业务写事务共同阻止并发宿主及旧版写入者。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { LocalDatabase } from "../packages/city/bin/local/database/LocalDatabase.js";
import { ensure_local_schema } from "../packages/city/bin/local/database/LocalSchema.js";
import { RootLease, resolve_resource_root } from "../packages/city/bin/local/resources/RootLease.js";

const configuration_tables = ["city_tokens", "workspaces", "groups", "platform_settings"];

/** 引用 SQLite 标识符，不能把数据库内的表名直接拼接为 SQL。 */
function quote_identifier(value) { return `"${value.replaceAll('"', '""')}"`; }

/** 读取完整定义；额外的历史表也参与转换前后的逐项核对。 */
function read_schema(database) {
  return database.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all();
}

/** 只忽略建表语句的格式空白，不能接受字段或约束差异。 */
function configuration_schema(database) {
  return read_schema(database).filter(row => configuration_tables.includes(row.tbl_name)).map(row => ({
    ...row, sql: row.sql?.replace(/\s+/gu, " ").trim() ?? null,
  }));
}

/** 用 SQLite 类型和值生成摘要；日志只输出数量，不输出配置、凭据和历史正文。 */
function content_digest(database) {
  const digest = createHash("sha256");
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
  const counts = {};
  for (const { name } of tables) {
    digest.update(JSON.stringify(name));
    const statement = database.prepare(`SELECT * FROM ${quote_identifier(name)}`);
    statement.setReadBigInts(true);
    const rows = statement.all().map(row => JSON.stringify(Object.values(row).map(value => {
      if (typeof value === "bigint") return ["integer", String(value)];
      if (value instanceof Uint8Array) return ["blob", Buffer.from(value).toString("hex")];
      return [typeof value, value];
    }))).sort();
    counts[name] = rows.length;
    for (const row of rows) digest.update(`${row}\n`);
  }
  return { sha256: digest.digest("hex"), counts };
}

/** 拒绝损坏库、外键违规和额外外部数据库依赖。 */
function validate_integrity(database) {
  const result = database.prepare("PRAGMA integrity_check").all();
  if (result.length !== 1 || result[0].integrity_check !== "ok") throw new Error("数据库完整性检查失败，未转换原库");
  if (database.prepare("PRAGMA foreign_key_check").all().length) throw new Error("数据库外键检查失败，未转换原库");
  if (database.prepare("SELECT 1 FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL TABLE%' LIMIT 1").get()) {
    throw new Error("不支持包含虚拟表的来源库，未转换原库");
  }
}

/** 只接受已核实的 v0 配置结构；当前格式重复执行返回无变化。 */
export async function convert_local_storage(root_input, apply = false) {
  const root_path = resolve_resource_root(root_input);
  const filename = path.join(root_path, "downcity.db");
  if (!fs.statSync(filename).isFile()) throw new Error(`数据库不是普通文件：${filename}`);
  const lease = RootLease.acquire_write(root_path);
  let temporary_path;
  let database;
  let transaction_open = false;
  try {
    temporary_path = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-local-conversion-"));
    database = new DatabaseSync(filename);
    database.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE;");
    transaction_open = true;
    const expected = new LocalDatabase({ filename: path.join(temporary_path, "expected.db"), wal: false });
    let target_schema;
    let target_application_id;
    let target_version;
    try {
      ensure_local_schema(expected);
      target_schema = configuration_schema(expected);
      target_application_id = Number(expected.prepare("PRAGMA application_id").get().application_id);
      target_version = Number(expected.prepare("PRAGMA user_version").get().user_version);
    } finally { expected.close(); }
    const application_id = Number(database.prepare("PRAGMA application_id").get().application_id);
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    const current = application_id === target_application_id && version === target_version;
    if (!current && (application_id !== 0 || version !== 0)) throw new Error(`不支持的来源格式：application_id=${application_id}, user_version=${version}`);
    if (JSON.stringify(configuration_schema(database)) !== JSON.stringify(target_schema)) {
      throw new Error("来源配置表结构与当前定义不一致，未转换原库");
    }
    validate_integrity(database);
    const schema_before = read_schema(database);
    const content_before = content_digest(database);
    if (current || !apply) return { status: current ? "already_current" : "ready", filename, ...content_before };

    // 备份来自另一只读连接，包含已提交 WAL；写事务始终持有，旧版写入者也无法介入。
    const backup_directory = fs.mkdtempSync(path.join(root_path, "local-storage-v0-backup-"));
    fs.chmodSync(backup_directory, 0o700);
    const backup_path = path.join(backup_directory, "downcity.db");
    const reader = new DatabaseSync(filename, { readOnly: true });
    try { await backup(reader, backup_path); } finally { reader.close(); }
    fs.chmodSync(backup_path, 0o600);
    const staged_path = path.join(temporary_path, "converted.db");
    fs.copyFileSync(backup_path, staged_path, fs.constants.COPYFILE_EXCL);
    const staged = new DatabaseSync(staged_path);
    try {
      // 先验证备份，再验证转换副本；任一不符都不改原库。
      validate_integrity(staged);
      if (JSON.stringify(read_schema(staged)) !== JSON.stringify(schema_before)
        || content_digest(staged).sha256 !== content_before.sha256) throw new Error("备份与来源数据不一致");
      staged.exec(`BEGIN IMMEDIATE; PRAGMA application_id = ${target_application_id}; PRAGMA user_version = ${target_version}; COMMIT;`);
      ensure_local_schema({ prepare: sql => staged.prepare(sql) });
      validate_integrity(staged);
      if (JSON.stringify(read_schema(staged)) !== JSON.stringify(schema_before)
        || content_digest(staged).sha256 !== content_before.sha256) throw new Error("转换副本的数据核对失败");
    } finally { staged.close(); }

    // 不替换正在使用 WAL 的文件；两项元数据在同一事务中原子提交。
    database.exec(`PRAGMA application_id = ${target_application_id}; PRAGMA user_version = ${target_version};`);
    ensure_local_schema({ prepare: sql => database.prepare(sql) });
    const receipt = { status: "converted", filename, backup_path, ...content_before, application_id: target_application_id, user_version: target_version };
    fs.writeFileSync(path.join(backup_directory, "receipt.json"), `${JSON.stringify({ ...receipt, status: "verified_copy" }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    database.exec("COMMIT;");
    transaction_open = false;
    return receipt;
  } finally {
    try {
      if (transaction_open) database?.exec("ROLLBACK;");
    } finally {
      database?.close();
      lease.release();
      if (temporary_path) fs.rmSync(temporary_path, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { root: { type: "string" }, apply: { type: "boolean", default: false } } });
    const result = await convert_local_storage(values.root, values.apply);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    console.error(`本地配置库转换失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
