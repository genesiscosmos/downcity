/** 验证配置格式离线转换的备份、WAL 保留、并发拒绝与失败不写入。 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LocalDatabase } from "../packages/city/bin/local/database/LocalDatabase.js";
import { ensure_local_schema } from "../packages/city/bin/local/database/LocalSchema.js";
import { RootLease, resolve_resource_root } from "../packages/city/bin/local/resources/RootLease.js";
import { convert_local_storage } from "./convert-local-storage.mjs";

/** 提供包含真实 JSON 设置和旧历史的隔离 v0 根。 */
async function with_legacy_root(run) {
  const root_path = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-conversion-test-"));
  const filename = path.join(root_path, "downcity.db");
  const database = new LocalDatabase({ filename });
  try {
    ensure_local_schema(database);
    database.execute_script(`
      PRAGMA application_id = 0; PRAGMA user_version = 0;
      INSERT INTO platform_settings VALUES ('test', '{"token":"private-value"}', 'created', 'updated');
      CREATE TABLE case_records (id INTEGER PRIMARY KEY, content BLOB, optional TEXT);
      INSERT INTO case_records VALUES (9223372036854775807, x'00FF01', NULL);
    `);
  } finally { database.close(); }
  try { await run(root_path, filename); }
  finally { fs.rmSync(root_path, { recursive: true, force: true }); }
}

/** 按只读连接读取格式，避免测试自行修复库。 */
function read_format(filename) {
  const database = new DatabaseSync(filename, { readOnly: true });
  try { return [database.prepare("PRAGMA application_id").get().application_id, database.prepare("PRAGMA user_version").get().user_version]; }
  finally { database.close(); }
}

test("预检不改变原库且不创建备份；转换保留 WAL 和全部历史，重复执行不重复备份", async () => {
  await with_legacy_root(async (root_path, filename) => {
    const writer = new DatabaseSync(filename);
    writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
    writer.prepare("INSERT INTO platform_settings VALUES (?, ?, ?, ?)").run("wal-only", '"committed-wal"', "c", "u");
    assert.ok(fs.statSync(`${filename}-wal`).size > 0);
    try {
      const preview = await convert_local_storage(root_path);
      assert.equal(preview.status, "ready");
      assert.equal(preview.counts.platform_settings, 2);
      assert.deepEqual(read_format(filename), [0, 0]);
      assert.equal(fs.readdirSync(root_path).some(name => name.startsWith("local-storage-v0-backup-")), false);

      const result = await convert_local_storage(root_path, true);
      assert.equal(result.status, "converted");
      assert.equal(result.sha256, preview.sha256);
      assert.equal(result.counts.case_records, 1);
      assert.deepEqual(read_format(filename), [0x44434359, 1]);
      assert.deepEqual(read_format(result.backup_path), [0, 0]);
      assert.equal(fs.statSync(result.backup_path).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(result.backup_path)).mode & 0o777, 0o700);
      const backup = new DatabaseSync(result.backup_path, { readOnly: true });
      try {
        assert.equal(backup.prepare("SELECT value_json FROM platform_settings WHERE key = 'wal-only'").get().value_json, '"committed-wal"');
        const history = backup.prepare("SELECT * FROM case_records");
        history.setReadBigInts(true);
        assert.equal(history.get().id, 9223372036854775807n);
        assert.deepEqual(Buffer.from(history.get().content), Buffer.from([0, 255, 1]));
      } finally { backup.close(); }
      const again = await convert_local_storage(root_path, true);
      assert.equal(again.status, "already_current");
      assert.equal(again.sha256, preview.sha256);
      assert.equal(fs.readdirSync(root_path).filter(name => name.startsWith("local-storage-v0-backup-")).length, 1);
    } finally { writer.close(); }
  });
});

test("错误表结构和未知格式拒绝转换，释放租约且保留源库", async () => {
  await with_legacy_root(async (root_path, filename) => {
    const changed = new DatabaseSync(filename);
    changed.exec("ALTER TABLE workspaces ADD COLUMN unexpected TEXT;");
    changed.close();
    await assert.rejects(convert_local_storage(root_path, true), /表结构/);
    assert.deepEqual(read_format(filename), [0, 0]);
    const lease = RootLease.acquire_write(resolve_resource_root(root_path));
    lease.release();
    assert.equal(fs.readdirSync(root_path).some(name => name.startsWith("local-storage-v0-backup-")), false);
  });
  await with_legacy_root(async (root_path, filename) => {
    const changed = new DatabaseSync(filename);
    changed.exec("PRAGMA user_version = 99;");
    changed.close();
    await assert.rejects(convert_local_storage(root_path, true), /不支持的来源格式/);
    assert.deepEqual(read_format(filename), [0, 99]);
  });
});

test("活动宿主租约及旧版数据库写事务均阻止离线转换", async () => {
  await with_legacy_root(async (root_path, filename) => {
    const lease = RootLease.acquire_write(resolve_resource_root(root_path));
    try { await assert.rejects(convert_local_storage(root_path, true), /owned by a host/); }
    finally { lease.release(); }
    const writer = new DatabaseSync(filename);
    writer.exec("BEGIN IMMEDIATE;");
    try { await assert.rejects(convert_local_storage(root_path, true), /locked/); }
    finally { writer.exec("ROLLBACK;"); writer.close(); }
    assert.deepEqual(read_format(filename), [0, 0]);
  });
});

test("外键损坏在写入格式和创建备份之前拒绝", async () => {
  await with_legacy_root(async (root_path, filename) => {
    const changed = new DatabaseSync(filename);
    changed.exec("PRAGMA foreign_keys = OFF; CREATE TABLE legacy_refs (parent_id INTEGER REFERENCES case_records(id)); INSERT INTO legacy_refs VALUES (1);");
    changed.close();
    await assert.rejects(convert_local_storage(root_path, true), /外键/);
    assert.deepEqual(read_format(filename), [0, 0]);
  });
});

test("CLI 默认仅预检，输出不含设置凭据，缺失库不自动创建", async () => {
  await with_legacy_root(async (root_path, filename) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./convert-local-storage.mjs", import.meta.url)), "--root", root_path], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).status, "ready");
    assert.equal(result.stdout.includes("private-value"), false);
    assert.deepEqual(read_format(filename), [0, 0]);
    await assert.rejects(convert_local_storage(path.join(root_path, "missing"), true), /ENOENT/);
    assert.equal(fs.existsSync(path.join(root_path, "missing")), false);
  });
});
