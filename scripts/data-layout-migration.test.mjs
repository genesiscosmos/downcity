/** 真实文件与 SQLite 的迁移回归；只使用临时根，覆盖中断、冲突和字节保留。 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { migrate_data_layout } from "./lib/data-layout-migration.mjs";
import { valid_layout_move } from "./lib/data-layout-plan.mjs";
import { inventory } from "./lib/data-layout-files.mjs";
import { load_layout_runtime } from "./lib/data-layout-runtime.mjs";

const runtime = await load_layout_runtime();
const user = { user_id: "local", display_name: "Synthetic", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-02T00:00:00.000Z" };

test("显式无备份迁移只移动原文件，校验与回滚不复制业务数据或改写数据库", async t => {
  const item = fixture(t, true);
  item.write("powers/task/tasks/a/task.md");
  item.write("agents/alice/memory/record.json");
  fs.mkdirSync(path.join(item.root, "agents/alice/powers/memory"), { recursive: true });
  const original = inventory(path.join(item.root, "downcity.db"));
  const inode = fs.statSync(path.join(item.root, "powers/task/tasks/a/task.md")).ino;
  const run = mode => migrate_data_layout({ root_path: item.root, receipt_path: item.backup, no_backup: true, mode });
  assert.equal((await run("apply")).backup_mode, "none");
  assert.equal(fs.existsSync(path.join(item.backup, "files")), false);
  assert.equal(fs.existsSync(path.join(item.backup, "downcity.db")), false);
  assert.equal(fs.statSync(path.join(item.root, "powers/task/data/shared/tasks/a/task.md")).ino, inode);
  assert.equal((await run("verify")).status, "verified");
  await run("rollback");
  assert.deepEqual(inventory(path.join(item.root, "downcity.db")), original);
  assert.equal(fs.statSync(path.join(item.root, "powers/task/tasks/a/task.md")).ino, inode);
  assert.ok(fs.existsSync(path.join(item.root, "agents/alice/powers/memory")));
});

test("无备份迁移中断保留门禁，按清单逆向移动恢复", async t => {
  const item = fixture(t);
  item.write("powers/task/tasks/a/task.md");
  item.write("agents/alice/memory/record.json");
  const run = mode => migrate_data_layout({ root_path: item.root, receipt_path: item.backup, no_backup: true, mode });
  const original_rename = fs.renameSync;
  fs.renameSync = (source, destination) => {
    if (source === path.join(item.root, "powers/task/tasks")) throw new Error("synthetic_interruption");
    return original_rename(source, destination);
  };
  try { await assert.rejects(run("apply"), /synthetic_interruption/); }
  finally { fs.renameSync = original_rename; }
  assert.ok(fs.existsSync(path.join(item.root, "data-layout-migration.pending")));
  await run("rollback");
  assert.ok(fs.existsSync(path.join(item.root, "powers/task/tasks/a/task.md")));
  assert.ok(fs.existsSync(path.join(item.root, "agents/alice/memory/record.json")));
  assert.equal(fs.existsSync(path.join(item.root, "data-layout-migration.pending")), false);
});

test("无备份模式拒绝身份数据库转换和已丢失的移动数据", async t => {
  const item = fixture(t);
  const run = mode => migrate_data_layout({ root_path: item.root, receipt_path: item.backup, no_backup: true, mode });
  item.write("user/user.json", JSON.stringify(user));
  await assert.rejects(run("apply"), /identity_migration_requires_backup/);
  assert.equal(fs.existsSync(item.backup), false);
  fs.unlinkSync(path.join(item.root, "user/user.json"));
  item.write("powers/task/tasks/a/task.md");
  await run("apply");
  fs.rmSync(path.join(item.root, "powers/task/data/shared/tasks"), { recursive: true });
  await assert.rejects(run("rollback"), /data_changed_after_migration/);
});

function fixture(t, with_database = false) {
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "downcity-layout-"));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "root"), backup = path.join(temporary, "backup");
  fs.mkdirSync(root);
  const write = (name, text = `synthetic:${name}`) => {
    const filename = path.join(root, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, text);
  };
  if (with_database) {
    const database = new runtime.LocalDatabase({ filename: path.join(root, "downcity.db") });
    runtime.ensure_local_schema(database);
    database.prepare("INSERT INTO platform_settings VALUES ('sentinel', '{}', 'original', 'original')").run();
    database.close();
  }
  return { root, backup, write, run: mode => migrate_data_layout({ root_path: root, backup_path: backup, mode }) };
}

test("Power 与 Agent 数据完整往返，空 Memory 占位不遮蔽有效数据，业务备份含链接与源码配置", async t => {
  const item = fixture(t);
  for (const filename of ["powers/task/tasks/a/task.md", "powers/task/logs/events.jsonl", "powers/messenger/messenger.db", "powers/messenger/messenger.db-wal", "powers/memory/user/records/current.json", "powers/memory/agent/id_legacy/archive.json", "powers/memory/.locks/scope.sqlite", "powers/mcp/auth/key.json", "powers/mcp/servers/old.toml", "powers/mcp/power.toml", "agents/alice/memory/agent/alice/manifest.json", "agents/alice/powers/web/browser/session.json", "agents/alice/powers/custom-power/data.json", "powers/custom-power/src/power.ts", "powers/custom-power/.runtime/secrets/version.json", "powers/task/config.toml", "agents/alice/agent.json", "agents/alice/sessions/chat/s1/attachments/image.bin", ".env"]) item.write(filename);
  fs.mkdirSync(path.join(item.root, "agents/alice/powers/memory"));
  fs.mkdirSync(path.join(item.root, "agents/bob/powers"), { recursive: true });
  item.write("agents/alice/skills/real/SKILL.md", "skill");
  fs.symlinkSync("real", path.join(item.root, "agents/alice/skills/linked"));
  item.write("agents/alice/powers/web/browser/profile/session.json");
  fs.symlinkSync("/synthetic/chrome/version", path.join(item.root, "agents/alice/powers/web/browser/profile/RunningChromeVersion"));
  const before = inventory(path.join(item.root, "agents"), { allow_links: true });
  const plan = await item.run("plan");
  assert.ok(plan.empty_directories.includes("agents/alice/powers/memory"));
  assert.ok(!fs.existsSync(item.backup));
  assert.deepEqual(inventory(path.join(item.root, "agents"), { allow_links: true }), before);
  assert.equal((await item.run("apply")).status, "verified");
  for (const file of ["auth/key.json", "servers/old.toml", "power.toml"]) assert.ok(fs.existsSync(path.join(item.root, "powers/mcp", file)));
  runtime.assert_shared_data_layout(item.root, "powers");
  assert.equal((await item.run("verify")).status, "verified");
  assert.equal(fs.readFileSync(path.join(item.root, "powers/memory/data/agents/alice/agent/alice/manifest.json"), "utf8"), "synthetic:agents/alice/memory/agent/alice/manifest.json");
  assert.equal(fs.readFileSync(path.join(item.root, "powers/messenger/data/shared/messenger.db-wal"), "utf8"), "synthetic:powers/messenger/messenger.db-wal");
  assert.equal(fs.readFileSync(path.join(item.backup, "files/.env"), "utf8"), "synthetic:.env");
  assert.equal(fs.readlinkSync(path.join(item.backup, "files/agents/alice/skills/linked")), "real");
  assert.equal(fs.readlinkSync(path.join(item.root, "powers/web/data/agents/alice/browser/profile/RunningChromeVersion")), "/synthetic/chrome/version");
  assert.ok(fs.existsSync(path.join(item.backup, "files/powers/custom-power/.runtime/secrets/version.json")));
  assert.equal(fs.statSync(item.backup).mode & 0o777, 0o700);
  assert.equal((await item.run("apply")).status, "not_required");
  assert.equal((await item.run("rollback")).status, "rolled_back");
  assert.deepEqual(inventory(path.join(item.root, "agents"), { allow_links: true }), before);
  assert.ok(fs.existsSync(path.join(item.root, "powers/task/tasks/a/task.md")));
});

for (const with_database of [true, false]) test(`旧根目录与本地用户身份迁移后可回滚：已有数据库=${with_database}`, async t => {
  const item = fixture(t, with_database);
  item.write("user/user.json", JSON.stringify(user));
  item.write("user/memory/records/current.json");
  item.write("memory/dreaming/ledger.json");
  item.write("city/interaction-management/management.json");
  await item.run("apply");
  await item.run("verify");
  const database = new DatabaseSync(path.join(item.root, "downcity.db"), { readOnly: true });
  try { assert.deepEqual({ ...database.prepare("SELECT * FROM local_user").get() }, user); }
  finally { database.close(); }
  await item.run("rollback");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(item.root, "user/user.json"))), user);
  assert.equal(fs.existsSync(path.join(item.root, "downcity.db")), with_database);
});

for (const stage of ["empty", "move", "user", "complete", "rollback"]) test(`迁移或回滚中断后可恢复：${stage}`, async t => {
  const item = fixture(t, true);
  item.write("powers/task/tasks/a/task.md");
  item.write("agents/alice/memory/records/current.json");
  item.write("user/user.json", JSON.stringify(user));
  fs.mkdirSync(path.join(item.root, "agents/alice/powers/memory"), { recursive: true });
  const original_rename = fs.renameSync, original_unlink = fs.unlinkSync, original_rmdir = fs.rmdirSync;
  if (stage === "rollback") await item.run("apply");
  fs.renameSync = (source, destination) => {
    if ((stage === "move" && source === path.join(item.root, "powers/task/tasks")) || (stage === "rollback" && source === path.join(item.root, "powers/task/data/shared/tasks"))) throw new Error("synthetic_interruption");
    return original_rename(source, destination);
  };
  fs.unlinkSync = filename => {
    if ((stage === "user" && filename === path.join(item.root, "user/user.json")) || (stage === "complete" && filename === path.join(item.root, "data-layout-migration.pending"))) throw new Error("synthetic_interruption");
    return original_unlink(filename);
  };
  fs.rmdirSync = (...args) => {
    const result = original_rmdir(...args);
    if (stage === "empty" && args[0] === path.join(item.root, "agents/alice/powers/memory")) throw new Error("synthetic_interruption");
    return result;
  };
  try { await assert.rejects(item.run(stage === "rollback" ? "rollback" : "apply"), /synthetic_interruption/); }
  finally { fs.renameSync = original_rename; fs.unlinkSync = original_unlink; fs.rmdirSync = original_rmdir; }
  assert.ok(fs.existsSync(path.join(item.root, "data-layout-migration.pending")));
  await assert.rejects(item.run("plan"), /pending/);
  await item.run("rollback");
  assert.ok(!fs.existsSync(path.join(item.root, "data-layout-migration.pending")));
  assert.ok(fs.existsSync(path.join(item.root, "agents/alice/powers/memory")));
  assert.ok(fs.existsSync(path.join(item.root, "agents/alice/memory/records/current.json")));
  assert.ok(fs.existsSync(path.join(item.root, "powers/task/tasks/a/task.md")));
});

for (const conflict of ["target", "duplicate_memory", "unknown", "source", "symlink", "running_daemon", "running_browser", "lease"]) test(`修改前拒绝冲突或写入者：${conflict}`, async t => {
  const item = fixture(t);
  item.write("powers/task/tasks/a/task.md");
  let lease;
  let pattern;
  if (conflict === "target") { item.write("powers/task/data/shared/tasks/b/task.md"); pattern = /destination_conflict/; }
  if (conflict === "duplicate_memory") { item.write("agents/alice/memory/a"); item.write("agents/alice/powers/memory/b"); pattern = /destination_conflict/; }
  if (conflict === "unknown") { item.write("powers/task/unowned/record"); pattern = /unknown_power_entry/; }
  if (conflict === "source") { item.write("extensions/legacy/source.ts"); pattern = /source_conversion_required/; }
  if (conflict === "symlink") { fs.mkdirSync(path.join(item.root, "powers/task/data")); fs.symlinkSync(item.root, path.join(item.root, "powers/task/data/shared")); pattern = /symbolic_link/; }
  if (conflict === "running_daemon") { item.write("runtimes/city/daemon.pid", String(process.pid)); pattern = /writers_running/; }
  if (conflict === "running_browser") {
    fs.mkdirSync(path.join(item.root, "agents/alice/powers/web/browser/profile"), { recursive: true });
    fs.symlinkSync(`synthetic-host-${process.pid}`, path.join(item.root, "agents/alice/powers/web/browser/profile/SingletonLock"));
    pattern = /writers_running/;
  }
  if (conflict === "lease") lease = runtime.RootLease.acquire_write(item.root);
  try { await assert.rejects(item.run("apply"), pattern); }
  finally { lease?.release(); }
  assert.ok(!fs.existsSync(item.backup));
  assert.ok(fs.existsSync(path.join(item.root, "powers/task/tasks/a/task.md")));
});

for (const kind of ["record", "deleted", "database", "backup", "receipt"]) test(`迁移后篡改阻止回滚：${kind}`, async t => {
  const item = fixture(t, true);
  item.write("powers/task/tasks/a/task.md");
  await item.run("apply");
  if (kind === "record") item.write("powers/task/data/shared/tasks/a/task.md", "changed");
  if (kind === "deleted") fs.rmSync(path.join(item.root, "powers/task/data/shared/tasks"), { recursive: true });
  if (kind === "database") {
    const database = new DatabaseSync(path.join(item.root, "downcity.db"));
    database.exec("UPDATE platform_settings SET value_json = '1'");
    database.close();
  }
  if (kind === "backup") fs.appendFileSync(path.join(item.backup, "files/powers/task/tasks/a/task.md"), "changed");
  if (kind === "receipt") {
    const filename = path.join(item.backup, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(filename));
    manifest.moves[0].destination = "../outside";
    fs.writeFileSync(filename, JSON.stringify(manifest));
  }
  await assert.rejects(item.run("rollback"));
  assert.ok(!fs.existsSync(path.join(item.root, "data-layout-migration.pending")));
});

test("Messenger SQLite 与未 checkpoint 的 WAL 原样迁移，提交记录保持可读", async t => {
  const item = fixture(t);
  fs.mkdirSync(path.join(item.root, "powers/messenger"), { recursive: true });
  const database_path = path.join(item.root, "powers/messenger/messenger.db");
  const created = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const database = new DatabaseSync(process.argv[1]);
    database.exec("PRAGMA journal_mode=WAL; CREATE TABLE messages (id TEXT PRIMARY KEY, body TEXT); INSERT INTO messages VALUES ('m1', 'synthetic');");
    process.exit(0);
  `, database_path], { encoding: "utf8" });
  assert.equal(created.status, 0, created.stderr);
  assert.ok(fs.statSync(database_path + "-wal").size > 0);
  const before = inventory(path.join(item.root, "powers/messenger"));
  await item.run("apply");
  await item.run("verify");
  await item.run("rollback");
  for (const entry of before.filter(entry => entry.kind === "file")) {
    assert.deepEqual(inventory(path.join(item.root, "powers/messenger", entry.path))[0], { ...entry, path: "" });
  }
  // SQLite 即使只读也会更新 SHM 的读取标记；完成字节核验后再打开业务数据库。
  const database = new DatabaseSync(database_path, { readOnly: true });
  try { assert.deepEqual({ ...database.prepare("SELECT * FROM messages").get() }, { id: "m1", body: "synthetic" }); }
  finally { database.close(); }
});

test("计划读取 downcity.db 的已提交 WAL，不忽略其中的身份冲突", async t => {
  const item = fixture(t);
  item.write("user/user.json", JSON.stringify(user));
  const created = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const database = new DatabaseSync(process.argv[1]);
    database.exec("PRAGMA journal_mode=WAL; CREATE TABLE local_user (user_id TEXT PRIMARY KEY, display_name TEXT, created_at TEXT, updated_at TEXT);");
    database.prepare("INSERT INTO local_user VALUES (?, ?, ?, ?)").run("local", "different", "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z");
    process.exit(0);
  `, path.join(item.root, "downcity.db")], { encoding: "utf8" });
  assert.equal(created.status, 0, created.stderr);
  await assert.rejects(item.run("plan"), /local_user_conflict/);
  assert.ok(!fs.existsSync(item.backup));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(item.root, "user/user.json"))), user);
});


test("保留历史 MCP 迁移回执的校验和回滚路径", () => {
  for (const dir of ["auth", "servers"]) {
    const source = `powers/mcp/${dir}`;
    assert.equal(valid_layout_move({ source, destination: `powers/mcp/data/shared/${dir}` }), true);
    assert.equal(valid_layout_move({ source, destination: `powers/skills/data/shared/${dir}` }), false);
  }
});
