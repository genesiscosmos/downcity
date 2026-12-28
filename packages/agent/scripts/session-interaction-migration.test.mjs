/** @file 验证Tool 只保存 ID，独立交互表可完整持久化。 */

import { AgentSessionStore } from "../bin/session/storage/agent-db/AgentSessionStore.js";
import { migrate_agent_session_interactions } from "../bin/session/storage/agent-db/AgentInteractionMigration.js";
import { SESSION_METADATA_SQL } from "../bin/session/storage/agent-db/AgentSessionSchema.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { create_result_ref } from "../bin/model/results/ResultReference.js";
import { create_session_storage } from "./helpers/SessionStorageFixture.mjs";

const session_id = "a4aaa5a0-0741-4679-bfe6-cf2b86fe4ced";

/** 创建测试用文件系统协议。 */
function create_files() {
  return {
    path_exists: async (file_path) => await fs.access(file_path).then(() => true, () => false),
    ensure_directory: async (directory_path) => await fs.mkdir(directory_path, { recursive: true }),
    file_size: async (file_path) => (await fs.stat(file_path)).size,
  };
}

/** 创建一个文件型 SessionStorage。 */
async function create_storage(directory_path) {
  const storage = await create_session_storage({
    session_id,
    agent_id: "agent-1",
    workspace_id: "workspace-1",
    origin: { category: "work", type: "work" },
    database_path: path.join(directory_path, "sessions.db"),
    database_location: { type: "file" },
    files: create_files(),
    attachments: {},
  });
  await storage.initialize();
  return storage;
}

/** 创建一条包含 Tool Part 的 Agent Message。 */
async function create_agent_message(storage) {
  await storage.create_message({
    message_id: "agent-1",
    session_id,
    turn_id: "turn-1",
    revision: 1,
    stable_part_sequence: 0,
    role: "agent",
    state: "done",
    created_at: 10,
    updated_at: 10,
    parts: [
      { part_id: "text-1", sequence: 1, step_id: "step-1", type: "text", text: "执行中", state: "done" },
      {
        part_id: "tool:call-1",
        sequence: 2,
        step_id: "step-1",
        type: "tool",
        tool_call_id: "call-1",
        tool_name: "shell_exec",
        state: "completed",
        input: { cmd: "ls" },
        output: null, model_output: null, disclosure_version: 1,
        result_ref: create_result_ref({ session_id, message_id: "agent-1", message_sequence: 1, part_id: "tool:call-1", category: "work" }, null),
      },
    ],
  });
}

/** 尝试写入独立 Interaction，验证当前数据库约束。 */
function insert_standalone_interaction(database_path) {
  const database = new DatabaseSync(database_path);
  try {
    database.prepare(
      `INSERT INTO message_parts (session_key, part_id, message_id, sequence, step_id, type, content, created_at, updated_at)
       SELECT session_key, 'standalone-interaction', 'agent-1', 3, NULL, 'interaction', '{}', 10, 10 FROM sessions WHERE session_id = '${session_id}'`,
    ).run();
  } finally { database.close(); }
}

test("Tool 只保存 ID，独立交互表读回后归属正确", async () => {
  const directory_path = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-tool-interaction-"));
  const database_path = path.join(directory_path, "sessions.db");
  const interaction = {
    interaction_id: "interaction:i-1",
    interaction_type: "approval",
    status: "resolved",
    request: {
      interaction_id: "interaction:i-1",
      turn_id: "turn-1",
      type: "approval",
      source: { type: "shell", tool_call_id: "call-1", tool_name: "shell_exec" },
      title: "Approve shell_exec",
      payload: { cmd: "ls" },
      created_at: 100,
    },
    response: { type: "approval", outcome: "resolved", payload: { approved: true } },
    resolved_at: 200,
  };
  const storage = await create_storage(directory_path);
  try {
    await create_agent_message(storage);
    const message = await storage.read_message("agent-1");
    const tool = { ...message.parts[1], interactions: [interaction] };
    await storage.update_message({
      message: { ...message, revision: 2, parts: [message.parts[0], tool] },
      expected_revision: 1, changed_parts: [tool],
    });
    for (const modified of [{ ...interaction, status: "pending" },
      { ...interaction, request: { ...interaction.request, turn_id: "wrong" } }, null]) {
      const changed = { ...tool, interactions: modified ? [modified] : [] };
      await assert.rejects(storage.update_message({ message: { ...message, revision: 3, parts: [message.parts[0], changed] },
        expected_revision: 2, changed_parts: [changed] }));
      assert.equal((await storage.read_message("agent-1")).revision, 2);
    }
  } finally { await storage.dispose(); }
  const db = new DatabaseSync(database_path);
  try {
    const read_tool = () => JSON.parse(db.prepare("SELECT content FROM message_parts WHERE type = 'tool'").get().content);
    const tool = read_tool();
    assert.deepEqual(tool.interaction_ids, [interaction.interaction_id]);
    assert.equal(tool.interactions, undefined);
    delete tool.interaction_ids;
    db.exec(`DROP TABLE session_interactions;
      CREATE TEMP TABLE current_metadata AS SELECT * FROM storage_metadata;
      DROP TABLE storage_metadata;
      ${SESSION_METADATA_SQL.replace("format_version = 19", "format_version = 18")}
      INSERT INTO storage_metadata SELECT singleton_id, agent_id, 18, generation, cursor_secret, created_at,
        first_business_write_at FROM current_metadata;
      DROP TABLE current_metadata; PRAGMA user_version = 18;`);
    const write_legacy = db.prepare("UPDATE message_parts SET content = ? WHERE type = 'tool'");
    write_legacy.run(JSON.stringify({ ...tool, interactions: [interaction, interaction] }));
    assert.throws(() => migrate_agent_session_interactions(db, "agent-1"), /source_conflict/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 18);
    assert.equal(read_tool().interactions.length, 2);
    write_legacy.run(JSON.stringify({ ...tool, interactions: [interaction] }));
    db.exec("UPDATE messages SET stable_part_sequence = 2");
    migrate_agent_session_interactions(db, "agent-1");
    migrate_agent_session_interactions(db, "agent-1");
    assert.deepEqual(read_tool().interaction_ids, [interaction.interaction_id]);
    assert.throws(() => write_legacy.run("{}"), /immutable/);
  } finally { db.close(); }
  const store = new AgentSessionStore({ agent_id: "agent-1", storage_root_path: directory_path,
    database_location: { type: "file" }, files: create_files() });
  try {
    for (const query of [{ status: "resolved" }, { session_id, turn_id: "turn-1" }, { interaction_id: interaction.interaction_id }]) {
      const records = await store.list_interactions(query);
      assert.deepEqual(records.map(item => item.interaction), [interaction]);
      assert.equal(records[0].can_respond, false);
    }
    assert.deepEqual(await store.list_interactions({ status: "denied" }), []);
    assert.deepEqual(await store.list_pending_interactions(), []);
  } finally { await store.dispose(); }
  assert.throws(() => insert_standalone_interaction(database_path), /CHECK constraint failed|incompatible/);
  const reopened = await create_storage(directory_path);
  try {
    const message = await reopened.read_message("agent-1");
    assert.deepEqual(message.parts[1].interactions, [interaction]);
    assert.equal(message.parts[1].tool_call_id, "call-1");
    assert.equal(message.parts.length, 2);
  } finally {
    await reopened.dispose();
    await fs.rm(directory_path, { recursive: true, force: true });
  }
});

test("流式 Tool 的 pending、生命周期、输入版本与历史共享同一事务", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-pending-"));
  const storage = await create_storage(directory);
  const store = new AgentSessionStore({ agent_id: "agent-1", storage_root_path: directory,
    database_location: { type: "file" }, files: create_files() });
  const request = { interaction_id: "i-1", turn_id: "turn", type: "approval", payload: {}, created_at: 1,
    source: { type: "tool", tool_call_id: "call-1", tool_name: "example" } };
  const pending = { interaction_id: request.interaction_id, interaction_type: request.type, request, status: "pending" };
  const tool = { part_id: "tool:call-1", sequence: 1, step_id: "step", type: "tool", tool_call_id: "call-1",
    tool_name: "example", state: "waiting-user", input: {}, interactions: [pending] };
  try {
    await storage.create_message({ session_id, message_id: "msg", role: "agent", state: "streaming", turn_id: "turn",
      revision: 1, stable_part_sequence: 0, created_at: 1, updated_at: 1, parts: [tool] });
    const lease = await store.acquire_read_lease();
    try {
      const evidence = async () => (await lease.read({ command: "lifecycle_evidence" })).filter(row => row.kind === "pending_interaction");
      assert.deepEqual((await evidence()).map(row => row.record_id), ["i-1"]);
      assert.deepEqual((await store.list_pending_interactions()).map(item => item.interaction), [pending]);
      const before = await storage.read_input_versions();
      assert.equal(before.has_pending_interactions, true);
      const message = await storage.read_message("msg");
      const resolved = { ...pending, status: "resolved", resolved_at: 2,
        response: { type: "approval", outcome: "resolved", payload: { approved: true } } };
      const changed = { ...tool, state: "running", interactions: [resolved] };
      await storage.update_message({ message: { ...message, revision: 2, parts: [changed] },
        expected_revision: 1, changed_parts: [changed] });
      assert.deepEqual(await evidence(), []);
      assert.deepEqual(await store.list_pending_interactions(), []);
      const after = await storage.read_input_versions();
      assert.equal(after.has_pending_interactions, false);
      assert.notDeepEqual(after.messages, before.messages);
      const part = await lease.read({ command: "part", session_id, archived: false, part_id: tool.part_id });
      assert.deepEqual(part.interactions, [resolved]);
    } finally { await lease.release(); }
  } finally {
    await store.dispose();
    await storage.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
