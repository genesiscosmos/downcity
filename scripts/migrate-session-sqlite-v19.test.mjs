/** 只在新建临时数据根运行真实 CLI，验证门禁、跨库发布中断、重试和恢复。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath as file_path } from "node:url";
import { spawnSync as spawn } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { load_runtime } from "./lib/session-runtime.mjs";
import { migrate, preflight, plan_batch } from "./lib/session-v19-migration.mjs";
import { fingerprint_file } from "./lib/session-v9-database.mjs";

/** 每个旧库包含一个有相同交互 ID、不同会话来源的 Tool。 */
function create_database(root, runtime, agent_id, fork = false) {
  const dir = path.join(root, "agents", agent_id);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, "sessions.db");
  const db = new DatabaseSync(target);
  try {
    db.exec(runtime.AGENT_SESSION_SCHEMA_SQL);
    db.prepare(`INSERT INTO storage_metadata(singleton_id,agent_id,format_version,generation,cursor_secret,created_at)
      VALUES(1,?,?,?,randomblob(32),1)`).run(agent_id, runtime.AGENT_SESSION_SCHEMA_VERSION, uuid());
    db.exec(`PRAGMA user_version=${runtime.AGENT_SESSION_SCHEMA_VERSION}`);
    if (runtime.AGENT_SESSION_SCHEMA_VERSION === 18) {
      db.prepare(`INSERT INTO sessions(session_key,session_id,type,kind,timezone,message_count,created_at,updated_at)
        VALUES(1,?,'work','work','UTC',1,1,1)`).run(uuid());
      db.prepare(`INSERT INTO messages(session_key,message_id,turn_id,sequence,role,state,created_at,updated_at,
        origin_session_id,origin_message_id,origin_turn_id) VALUES(1,'message',?,1,'agent',?,1,1,?,?,?)`)
        .run(...(fork ? ["copy", "done", uuid(), "prior-message", "prior-turn"] : ["turn", "streaming", null, null, null]));
      const request = { interaction_id: "shared", type: "approval", turn_id: "turn", created_at: 1,
        source: { type: "tool", tool_call_id: "call", tool_name: "example" }, payload: {} };
      const content = { tool_call_id: "call", tool_name: "example", state: "waiting-user", input: {},
        interactions: [{ interaction_id: "shared", interaction_type: "approval", request, status: "pending" }] };
      db.prepare(`INSERT INTO message_parts VALUES(1,'tool:call','message',1,'step','tool',?,1,1)`).run(JSON.stringify(content));
    }
  } finally { db.close(); }
  return target;
}

test("v19 根门禁、只读预检、跨库发布续跑与恢复", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-v19-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runtime = await load_runtime();
  const historical = await load_runtime(true, "historical-v18");
  const empty = path.join(dir, "new");
  fs.mkdirSync(empty);
  await runtime.assert_session_storage_ready(empty);
  create_database(empty, runtime, "fresh");
  await runtime.assert_session_storage_ready(empty);
  const root = fs.realpathSync(dir) + "/root", batch = path.join(dir, "batch");
  const marker = path.join(root, "session-storage.json"), manifest = path.join(batch, "manifest.json");
  const files = ["first", "second"].map(id => create_database(root, historical, id));
  const original = files.map(fingerprint_file);
  await assert.rejects(runtime.assert_session_storage_ready(root), /session_migration_required/);
  fs.writeFileSync(marker, JSON.stringify({ format_version: 18, state: "ready" }));
  await assert.rejects(runtime.assert_session_storage_ready(root), /actual_version=18.*expected_version=19/);
  function cli(mode, stopped = false) {
    const result = spawn(process.execPath, [file_path(new URL("./migrate-session-sqlite-v19.mjs", import.meta.url)),
      `--${mode}`, "--root", root, "--batch", batch, ...(stopped ? ["--writers-stopped"] : [])], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  }
  assert.equal(cli("preflight").session_interactions, 2);
  assert.deepEqual(files.map(fingerprint_file), original);
  assert.equal(cli("status").status, "planned");
  // 真实发布路径第二库替换前模拟 I/O 异常，保留第一库、清单和根标记的实际状态。
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to === files[1]) throw new Error("interrupted_publish");
      return rename(from, to);
    };
    await assert.rejects(migrate(root, batch, runtime, historical), /interrupted_publish/);
  } finally { fs.renameSync = rename; }
  assert.equal(JSON.parse(fs.readFileSync(manifest)).status, "publishing");
  assert.notEqual(fingerprint_file(files[0]), original[0]);
  assert.equal(fingerprint_file(files[1]), original[1]);
  await assert.rejects(runtime.assert_session_storage_ready(root), /session_migration_required/);
  assert.equal(cli("apply", true).status, "ready");
  assert.deepEqual(files.map(fingerprint_file), JSON.parse(fs.readFileSync(manifest)).artifacts.map(item => item.target_fingerprint));
  assert.equal(cli("verify").status, "verified");
  assert.equal(cli("apply", true).status, "verified");
  await runtime.assert_session_storage_ready(root);
  assert.equal(cli("restore", true).status, "restored");
  assert.deepEqual(files.map(fingerprint_file), original);
  await assert.rejects(runtime.assert_session_storage_ready(root), /session_migration_required/);
});

test("v18 CLI 固定历史目标，允许分批继续升级 v19", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-chain-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "root");
  create_database(root, await load_runtime(true, "historical-v17"), "sample");
  for (const version of [18, 19]) {
    const script = file_path(new URL(`./migrate-session-sqlite-v${version}.mjs`, import.meta.url));
    for (const mode of ["preflight", "apply", "verify"]) {
      const result = spawn(process.execPath, [script, `--${mode}`, "--root", root, "--batch", path.join(dir, `batch-${version}`),
        ...(mode === "apply" ? ["--writers-stopped"] : [])], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr + result.stdout);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "session-storage.json"))).format_version, version);
  }
  await (await load_runtime()).assert_session_storage_ready(root);
});

test("v18 旧配置列仅允许空值，混合披露版本保留原文并拒绝未知版本", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-v19-legacy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runtime = await load_runtime();
  const historical = await load_runtime(true, "historical-v18");
  const root = path.join(dir, "root"), batch = path.join(dir, "batch");
  const prior = await load_runtime(true, "historical-v16");
  const table = /CREATE TABLE session_configuration \([\s\S]*?\n\) STRICT;/u;
  const file = create_database(root, { ...historical,
    AGENT_SESSION_SCHEMA_SQL: historical.AGENT_SESSION_SCHEMA_SQL.replace(table, prior.AGENT_SESSION_SCHEMA_SQL.match(table)[0]),
  }, "legacy");
  const db = new DatabaseSync(file);
  const snapshots = [];
  try {
    db.exec(`UPDATE session_configuration SET system_snapshot='keep', execution_profile='{}'`);
    const inspect = () => preflight(root, runtime, historical).blockers;
    assert.equal(inspect()[0].reason, "session_system_snapshot_not_empty");
    db.exec("UPDATE session_configuration SET system_snapshot=NULL");
    const { session_id } = db.prepare("SELECT session_id FROM sessions").get();
    for (const version of [1, 2, 3, 4]) {
      const part_id = `tool:v${version}`;
      const content = JSON.stringify({ tool_call_id: `v${version}`, tool_name: "example", state: "completed",
        input: {}, output: "ok", model_output: "ok", disclosure_version: version,
        disclosure_budget: version === 1 ? undefined : version === 2 ? 32768 : runtime.RESULT_TOKENS,
        result_ref: runtime.create_result_ref({ session_id, message_id: "message", message_sequence: 1, part_id }, "ok") });
      db.prepare(`INSERT INTO message_parts VALUES(1,?,'message',?,'step','tool',?,1,1)`).run(part_id, version + 1, content);
      if (version < 4) snapshots.push(content);
    }
    assert.equal(inspect()[0].reason, "session_variables_message_codec_rejected");
    db.exec("DELETE FROM message_parts WHERE sequence=5");
  } finally { db.close(); }
  assert.deepEqual(plan_batch(root, batch, runtime, historical).blockers, []);
  await migrate(root, batch, runtime, historical);
  const target = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual({ ...target.prepare("SELECT * FROM session_configuration").get() }, { session_key: 1, execution_profile: "{}" });
    assert.deepEqual(target.prepare("SELECT content FROM message_parts WHERE sequence>1 ORDER BY sequence").all().map(row => row.content), snapshots);
  } finally { target.close(); }
});

test("多次分支只保留终态交互的原始轮次，拒绝待处理请求的轮次冲突", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-v19-fork-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const runtime = await load_runtime();
  const historical = await load_runtime(true, "historical-v18");
  const db = new DatabaseSync(create_database(dir, historical, "fork", true));
  try {
    const { session_id } = db.prepare("SELECT session_id FROM sessions").get();
    const content = JSON.parse(db.prepare("SELECT content FROM message_parts").get().content);
    Object.assign(content, { state: "completed", output: null, model_output: null, disclosure_version: 1,
      result_ref: runtime.create_result_ref({ session_id, message_id: "message", message_sequence: 1, part_id: "tool:call" }, null) });
    const save = () => db.prepare("UPDATE message_parts SET content=?").run(JSON.stringify(content));
    const upgrade = () => runtime.migrate_agent_session_interactions(db, "fork");
    save();
    assert.throws(upgrade, /session_interaction_source_conflict/);
    content.interactions[0].status = "resolved";
    save();
    upgrade();
    const entry = db.prepare("SELECT turn_id,snapshot FROM session_interactions").get();
    assert.equal(entry.turn_id, "turn");
    assert.deepEqual(JSON.parse(entry.snapshot), content.interactions[0]);
  } finally { db.close(); }
});
