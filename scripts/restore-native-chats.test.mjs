/** 误迁移Chat的修正必须保留原生消息、项目Work，并拒绝删除有差异的副本。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { acquire_agent_session_storage } from "../packages/agent/bin/session/storage/agent-db/AgentSessionRuntime.js";
import { AgentSessionStorage } from "../packages/agent/bin/session/storage/agent-db/AgentSessionStorage.js";
import { import_history } from "./lib/work-history/import.mjs";
import { restore_chat_records } from "./restore-native-chats.mjs";
import { fingerprint } from "./lib/work-history/sources.mjs";

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-restore-chat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const storage_root_path = path.join(root, "agents", "agent"); fs.mkdirSync(storage_root_path, { recursive: true });
  const filename = path.join(storage_root_path, "sessions.db");
  const lease = await acquire_agent_session_storage({ agent_id: "agent", database_path: filename, allow_create: true }, false);
  const session_id = "10000000-0000-4000-a000-000000000001";
  const storage = new AgentSessionStorage({ files: {}, agent_id: "agent", session_id, type: "chat", kind: "desktop", storage_root_path, lease });
  await storage.initialize();
  await storage.create_message({ message_id: "message", session_id, role: "user", revision: 1, created_at: 1, updated_at: 1,
    parts: [{ part_id: "part", sequence: 1, type: "text", text: "preserved chat" }] });
  await storage.dispose(); await lease.release();
  const source = new DatabaseSync(filename, { readOnly: true }); const session = source.prepare("SELECT * FROM sessions").get(); source.close();
  const configuration = path.join(root, "downcity.db"); const config = new DatabaseSync(configuration); config.exec("CREATE TABLE settings(value TEXT)"); config.close();
  const database = new DatabaseSync(path.join(root, "work.db")); database.exec("PRAGMA foreign_keys=ON"); t.after(() => database.close());
  // 模拟旧转换器：忽略原Chat类型，生成Work副本，来源审计仍指向真实Chat。
  const receipt = { sessions: 0, archived_sessions: 0, messages: 0, parts: 0 };
  import_history(database, { work_paths: [], configuration, superseded: [], agents: [{ agent_id: "agent", filename, variables: [], sessions: [{ ...session, type: "work" }] }] }, value => value, receipt);
  const body = JSON.stringify({ session });
  database.prepare("UPDATE legacy_sources SET body=? WHERE source_key=?").run(body, `session:agent:${session_id}`);
  database.prepare("INSERT INTO works VALUES('project-work','project','local','keep','project-branch','project-branch',1,0,0)").run();
  return { root, database, session_id, filename };
}

test("移除完全一致的Chat副本，保留来源审计与项目Work，重试幂等", async t => {
  const { root, database, filename } = await fixture(t);
  const before = fingerprint(filename);
  assert.deepEqual(restore_chat_records(database, root, {}), { chats: 1, messages: 1 });
  assert.equal(fingerprint(filename), before);
  assert.deepEqual(database.prepare("SELECT work_id FROM works").all().map(row => row.work_id), ["project-work"]);
  assert.equal(database.prepare("SELECT work_id FROM legacy_sources WHERE source_key LIKE 'session:%'").get().work_id, null);
  assert.deepEqual(restore_chat_records(database, root, {}), { chats: 0, messages: 0 });
});

test("消息发生变化时整个事务回滚，保留待核对的Chat副本", async t => {
  const { root, database, session_id } = await fixture(t);
  database.prepare("UPDATE messages SET body=json_set(body,'$.parts[0].text','new content')").run();
  assert.throws(() => restore_chat_records(database, root, {}), /chat_restore_message_changed/);
  assert.equal(database.prepare("SELECT count(*) n FROM messages").get().n, 1);
  assert.equal(database.prepare("SELECT work_id FROM legacy_sources WHERE source_key LIKE 'session:%'").get().work_id, session_id);
});
