import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { migrate_blocks } from "./lib/block-migration.mjs";
import { load_layout_runtime } from "./lib/data-layout-runtime.mjs";

const { assert_shared_data_layout: check } = await load_layout_runtime();
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blocks-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "city");
  fs.mkdirSync(`${root}/powers/task`, { recursive: true });
  fs.writeFileSync(`${root}/powers/task/power.toml`, "original");
  fs.mkdirSync(`${root}/agents/a/hooks`, { recursive: true });
  fs.writeFileSync(`${root}/agents/a/hooks/rules.json`, '[{"rule":{"action":{"power":"task"}}}]');
  return root;
}

test("离线副本保留来源，应用内升级保留旧配置与 Hook", t => {
  const root = fixture(t);
  execFileSync(process.execPath, [fileURLToPath(new URL("./migrate-blocks.mjs", import.meta.url)), "--offline", root, root + "-copy"]);
  assert.ok(fs.existsSync(`${root}-copy/blocks/task/block.toml`));
  const backup = migrate_blocks(root, check);
  assert.equal(fs.readFileSync(`${backup}/powers/task/power.toml`, "utf8"), "original");
  assert.ok(fs.existsSync(`${root}/blocks/task/block.toml`));
  const action = dir => JSON.parse(fs.readFileSync(`${dir}/agents/a/hooks/rules.json`))[0].rule.action;
  assert.deepEqual(action(backup), { power: "task" });
  assert.deepEqual(action(root), { block: "task" });
  assert.throws(() => migrate_blocks(root, check));
});

test("发布校验失败恢复原件，混合目录拒绝迁移", t => {
  const root = fixture(t);
  assert.throws(() => migrate_blocks(root, (dir, layout) => {
    if (dir === root && layout === "blocks") throw new Error("rollback");
    check(dir, layout);
  }), /rollback/);
  assert.ok(fs.existsSync(`${root}/powers/task/power.toml`));
  assert.ok(!fs.existsSync(`${root}/block-conversion.pending`));
  fs.mkdirSync(`${root}/blocks`);
  assert.throws(() => migrate_blocks(root, check));
});

test("仅归档早于当前收件箱的旧通知，时间重叠时保留原件", t => {
  const root = fixture(t);
  const dir = `${root}/powers/notification`;
  fs.mkdirSync(`${dir}/data/shared`, { recursive: true });
  const record = created_at => JSON.stringify([{ created_at, power_id: "task", target: { kind: "agent_session" } }]);
  fs.writeFileSync(`${dir}/data/shared/notifications.json`, record(2));
  fs.writeFileSync(`${dir}/notifications.json`, record(2));
  assert.throws(() => migrate_blocks(root, check), /notification_layout_migration_required/);
  fs.writeFileSync(`${dir}/notifications.json`, record(1));
  migrate_blocks(root, check);
  assert.equal(fs.readFileSync(`${root}/blocks/notification/notifications.legacy.json`, "utf8"), record(1));
  assert.equal(JSON.parse(fs.readFileSync(`${root}/blocks/notification/data/shared/notifications.json`))[0].block_id, "task");
});

test("稳定片段仅在转换事务中允许改名，成功和回滚后仍禁止修改", async t => {
  const { DatabaseSync } = await import("node:sqlite");
  const root = fixture(t);
  const file = `${root}/agents/a/sessions.db`;
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA user_version=18;
    CREATE TABLE storage_metadata(singleton_id,agent_id,format_version);
    INSERT INTO storage_metadata VALUES(1,'a',18);
    CREATE TABLE messages(role,meta);
    CREATE TABLE message_parts(type,content);
    INSERT INTO message_parts VALUES('view','{"power_id":"task","text":"power_id"}');
    CREATE TRIGGER message_parts_stable_prefix_update BEFORE UPDATE ON message_parts
      BEGIN SELECT RAISE(ABORT,'stable Part content is immutable'); END;`);
  db.close();
  migrate_blocks(root, check);
  const result = new DatabaseSync(file);
  t.after(() => result.close());
  assert.deepEqual(JSON.parse(result.prepare("SELECT content FROM message_parts").get().content), { block_id: "task", text: "power_id" });
  const check_guard = () => assert.throws(() => result.exec("UPDATE message_parts SET content='{}'"), /immutable/);
  check_guard();
  result.exec(`INSERT INTO message_parts VALUES('view','{"power_id":"task","block_id":"other"}')`);
  const { convert_database } = await import("./lib/block-storage-conversion.mjs");
  assert.throws(() => convert_database(file, "a"), /conflicting_session_fields/);
  check_guard();
});
