/** 仅在 mkdtemp fixture 中验证 owner 生命周期投影，不访问真实 Agent 或业务数据库。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash as create_hash, randomUUID as random_uuid } from "node:crypto";
import test from "node:test";
import { AgentSessionDatabase } from "../bin/session/storage/agent-db/AgentSessionDatabase.js";
import { AgentSessionBrowser } from "../bin/session/storage/agent-db/AgentSessionBrowser.js";
import { encode_lifecycle_record, completion_lifecycle_header, delegation_lifecycle_header } from "../bin/agent/AgentLifecycleHeader.js";
import { read_agent_lifecycle_references } from "../bin/session/storage/AgentLifecycleReferences.js";
import { read_agent_pending_references, has_delivered_session_turn } from "../bin/session/storage/AgentPendingReferences.js";

/** 独立临时根，测试失败也清理 fixture。 */
async function with_root(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-lifecycle-"));
  try { await run(root); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

/** 完成记录沿用生产稳定键，但内容完全由本 fixture 构造。 */
async function save_completion(root, state, session_id = random_uuid(), turn_id = "turn", extra = {}) {
  const completion_id = `completion:${session_id}:${turn_id}`;
  const record = { type: "chat", kind: "chat", state, deliveries: {},
    event: { completion_id, session_id, turn_id, status: "completed", result: { success: true, text: "fixture" }, messages: [] }, ...extra };
  const directory = path.join(root, "completions");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, `${create_hash("sha256").update(completion_id).digest("hex")}.json`), encode_lifecycle_record(record, completion_lifecycle_header(record)));
  return record;
}

/** 只写 fixture 新建库；原始 SQL 便于构造历史缺日志与孤立交互证据。 */
function seed_database(root, run) {
  const owner = new AgentSessionDatabase({ agent_id: "owner", database_path: path.join(root, "sessions.db"), allow_create: true });
  try { return run(owner.database); }
  finally { owner.close(); }
}

function add_session(database, archived = false) {
  const session_id = random_uuid();
  const row = database.prepare(`INSERT INTO sessions(session_id, type, kind, timezone, archived, archived_at, created_at, updated_at)
    VALUES (?, 'chat', 'chat', 'UTC', ?, ?, 1, 1) RETURNING session_key`).get(session_id, archived ? 1 : 0, archived ? 1 : null);
  return { session_id, session_key: row.session_key };
}

function add_message(database, session_key, role, turn_id, state = null, sequence = 1) {
  const message_id = random_uuid();
  database.prepare(`INSERT INTO messages(session_key, message_id, turn_id, sequence, role, state, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, 1)`).run(session_key, message_id, turn_id, sequence, role, state);
  return message_id;
}

test("普通 agent.list/get 工具输出、callback.data、powers 不形成生命周期引用", async () => {
  await with_root(async root => {
    const session_id = random_uuid();
    const messages = [{ role: "agent", parts: [
      { type: "tool", tool_name: "agent.list", output: { agents: [{ agent_id: "target" }] } },
      { type: "tool", tool_name: "agent.get", output: { parent: { agent_id: "target" }, target_agent_id: "target" } },
      { type: "input", meta: { from: { kind: "user", user_id: "local" },
        callback: { name: "custom", data: { agent_id: "target" } }, powers: { parent_agent_id: "target" } } },
    ] }, { role: "user", meta: { from: { kind: "user", user_id: "local" },
      callback: { agent_id: "target" }, powers: { agent_id: "target" } }, parts: [] }];
    const event = { completion_id: `completion:${session_id}:turn`, session_id, turn_id: "turn", messages };
    await save_completion(root, "pending", session_id, "turn", { event });
    assert.deepEqual(await read_agent_lifecycle_references(root, "owner", "target"), []);
    assert.equal((await read_agent_pending_references(root, "owner")).length, 1, "owner 自身仍被待投递日志保护");
    assert.deepEqual(await fs.readdir(root), ["completions"], "跨 Agent 读取不创建或打开 canonical 库");
  });
});

test("pending 委派、真正 descriptor parent 和 from=session 路由均保护目标", async () => {
  await with_root(async root => {
    await fs.mkdir(path.join(root, "delegations"));
    const delegation = { delegation_id: "a".repeat(64), caller: { agent_id: "target" }, execution_state: "running", delivery_state: "pending" };
    await fs.writeFile(path.join(root, "delegations", `${delegation.delegation_id}.json`), encode_lifecycle_record(delegation, delegation_lifecycle_header(delegation)));
    const session_id = random_uuid();
    await save_completion(root, "prepared", session_id, "turn", { parent: { agent_id: "target", session_id: random_uuid() } });
    const routed_session = random_uuid();
    await save_completion(root, "pending", routed_session, "routed", { event: {
      completion_id: `completion:${routed_session}:routed`, session_id: routed_session, turn_id: "routed", messages: [
        { role: "user", parts: [], meta: { from: { kind: "session", agent_id: "target", session_id: random_uuid(), type: "chat" } } },
      ],
    } });
    const references = await read_agent_lifecycle_references(root, "owner", "target");
    assert.equal(references.filter(item => item.kind === "pending_delegation").length, 1);
    assert.equal(references.filter(item => item.kind === "pending_completion").length, 2);
    await save_completion(root, "delivered", session_id, "turn", { parent: { agent_id: "target", session_id: random_uuid() } });
    assert.equal((await read_agent_lifecycle_references(root, "owner", "target")).filter(item => item.kind === "pending_completion").length, 1);
  });
});

test("done 消息缺完成日志返回 unknown_turn；只有 delivered 能证明 Turn 已收口", async () => {
  await with_root(async root => {
    const session_id = seed_database(root, database => {
      const session = add_session(database);
      add_message(database, session.session_key, "user", "turn");
      add_message(database, session.session_key, "agent", "turn", "done", 2);
      return session.session_id;
    });
    const unknown = await read_agent_lifecycle_references(root, "owner", "owner");
    assert.deepEqual(unknown.map(item => [item.kind, item.reason]), [["unknown_turn", "completion_record_missing"]]);
    assert.equal(await has_delivered_session_turn(root, session_id, "turn"), false);
    await save_completion(root, "pending", session_id);
    assert.equal((await read_agent_lifecycle_references(root, "owner", "owner"))[0].kind, "pending_completion");
    assert.equal(await has_delivered_session_turn(root, session_id, "turn"), false);
    await save_completion(root, "delivered", session_id);
    assert.deepEqual(await read_agent_lifecycle_references(root, "owner", "owner"), []);
    assert.equal(await has_delivered_session_turn(root, session_id, "turn"), true);
  });
});

test("窄 Worker 读只返回非归档身份、streaming 和 pending interaction；不返回 Parts 正文", async () => {
  await with_root(async root => {
    seed_database(root, database => {
      const active = add_session(database);
      const message_id = add_message(database, active.session_key, "agent", "turn", "done");
      add_message(database, active.session_key, "agent", "streaming-turn", "streaming", 2);
      database.prepare(`INSERT INTO message_parts(session_key, part_id, message_id, sequence, type, content, created_at, updated_at)
        VALUES (?, 'tool', ?, 1, 'tool', ?, 1, 1)`).run(active.session_key, message_id, JSON.stringify({
          state: "waiting-user", output: { agent_id: "unrelated", text: "SECRET_BODY" },
          interactions: [{ interaction_id: "interaction", status: "pending", request: { text: "SECRET_BODY" } }],
        }));
      const archived = add_session(database, true);
      add_message(database, archived.session_key, "user", "old-turn");
      add_message(database, archived.session_key, "agent", "old-turn", "streaming", 2);
    });
    const browser = new AgentSessionBrowser({ storage_root_path: root, agent_id: "owner" });
    try {
      const evidence = await browser.lifecycle_evidence();
      assert.deepEqual(evidence.map(item => item.kind).sort(), ["pending_interaction", "streaming"]);
      assert.ok(evidence.every(item => Object.keys(item).sort().join() === "kind,record_id,session_id,turn_id"));
      assert.ok(!JSON.stringify(evidence).includes("SECRET_BODY"));
    } finally { await browser.dispose(); }
    const references = await read_agent_lifecycle_references(root, "owner", "owner");
    assert.deepEqual(references.map(item => item.kind).sort(), ["pending_interaction", "pending_turn"]);
    assert.deepEqual(await read_agent_lifecycle_references(root, "owner", "unrelated"), []);
  });
});

test("旧分区、损坏记录与缺失根显式返回带原因的 unknown_storage，读取不创建文件", async () => {
  await with_root(async root => {
    await fs.mkdir(path.join(root, "sessions"));
    const before = await fs.readdir(root);
    const legacy = await read_agent_lifecycle_references(root, "owner", "owner");
    assert.equal(legacy[0].kind, "unknown_storage");
    assert.match(legacy[0].reason, /canonical_lifecycle:session_migration_required/);
    assert.deepEqual(await fs.readdir(root), before);
    await fs.mkdir(path.join(root, "completions"));
    await fs.writeFile(path.join(root, "completions", `${"b".repeat(64)}.json`), "{broken");
    const corrupt = await read_agent_lifecycle_references(root, "owner", "target");
    assert.deepEqual(corrupt.map(item => [item.kind, item.reason]), [["unknown_storage", "owner_records:lifecycle_header_missing"]]);
    const missing = await read_agent_lifecycle_references(path.join(root, "missing"), "owner", "target");
    assert.equal(missing[0].kind, "unknown_storage");
    assert.match(missing[0].reason, /owner_root:ENOENT/);
  });
});

test("空新根可证明无证据；未知 SQLite 格式不能伪装空闲", async () => {
  await with_root(async root => {
    assert.deepEqual(await read_agent_lifecycle_references(root, "owner", "owner"), []);
    assert.deepEqual(await fs.readdir(root), []);
    await fs.writeFile(path.join(root, "sessions.db"), "not a database".repeat(100));
    const references = await read_agent_lifecycle_references(root, "owner", "owner");
    assert.equal(references[0].kind, "unknown_storage");
    assert.match(references[0].reason, /canonical_lifecycle:session_storage_not_database/);
  });
});


test("bounded lifecycle header never reads large or invalid event bodies; legacy missing header stays unknown", async () => with_root(async root => {
  const directory = path.join(root, "completions");
  await fs.mkdir(directory);
  const session_id = random_uuid();
  const completion_id = `completion:${session_id}:turn`;
  const file = path.join(directory, `${create_hash("sha256").update(completion_id).digest("hex")}.json`);
  const record = { type: "chat", kind: "chat", state: "pending", deliveries: {}, event: { completion_id, session_id, turn_id: "turn", messages: [], result: { text: "SECRET".repeat(1000000) } } };
  const encoded = encode_lifecycle_record(record, completion_lifecycle_header(record));
  // 完整正文故意不是 JSON；只读门禁必须只解释由 owner 原子发布的首行。
  await fs.writeFile(file, encoded.slice(0, encoded.indexOf("\n") + 1) + "INVALID_BODY".repeat(100000));
  const pending = await read_agent_lifecycle_references(root, "owner", "owner");
  assert.ok(pending.some(item => item.kind === "pending_completion"));
  assert.equal(JSON.stringify(pending).includes("SECRET"), false);
  await fs.writeFile(file, JSON.stringify(record));
  const legacy = await read_agent_lifecycle_references(root, "owner", "target");
  assert.equal(legacy[0].kind, "unknown_storage");
  assert.equal(legacy[0].reason, "owner_records:lifecycle_header_missing");
}));
