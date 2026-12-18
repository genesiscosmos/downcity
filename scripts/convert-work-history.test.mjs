/** 全局存储与离线历史转换的真实公开入口回归：范围、归档、私有历史、附件与发布恢复。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { WorkStore } from "../packages/agent/bin/work/storage/WorkStore.js";
import { WorkDatabase } from "../packages/agent/bin/work/storage/WorkDatabase.js";
import { LocalWorkBrowser } from "../packages/city/bin/local/runtime/LocalWorkBrowser.js";
import { convert_work_history, publish_batch } from "./convert-work-history.mjs";
import { acquire_agent_session_storage } from "../packages/agent/bin/session/storage/agent-db/AgentSessionRuntime.js";
import { AgentSessionStorage } from "../packages/agent/bin/session/storage/agent-db/AgentSessionStorage.js";

const human = { kind: "human", user_id: "local" };
const grant = { execute: true, tool_names: [], write_resources: false, read_branches: [], invite_agents: [], merge_scopes: [], input_budget: 10 };
function temporary(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), "downcity-work-conversion-")); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return fs.realpathSync(root); }

test("同一个全局库共享writer并保持Workspace幂等键、读取和生命周期隔离", async t => {
  const root = temporary(t); const database_path = path.join(root, "sessions.db");
  const left = new WorkStore({ database_path, workspace_id: "left", allow_create: true });
  const right = new WorkStore({ database_path, workspace_id: "right", allow_create: true });
  let global;
  t.after(async () => { await Promise.all([left.close(), right.close(), global?.close()]); });
  const input = { operation_key: "same-key", agent_id: "agent", title: "same", scope: "test", grant };
  const [a, b] = await Promise.all([left.history(human).create(input), right.history(human).create(input)]);
  global = new WorkStore({ database_path, workspace_id: "*", readonly: true });
  assert.notEqual(a.work_id, b.work_id);
  assert.equal((await left.created_work("same-key", human)).work_id, a.work_id);
  await assert.rejects(left.identity(b.work_id, human), /work_not_found/);
  assert.equal((await global.list(human)).length, 2);
  await assert.rejects(global.history(human).create(input), /work_workspace_scope_required/);
  await left.close();
  assert.equal((await right.identity(b.work_id, human)).workspace_id, "right");
  await right.close();
  assert.equal((await global.list(human)).length, 2);
});

async function fixture(root) {
  fs.mkdirSync(path.join(root, "agents", "agent"), { recursive: true });
  const configuration = new DatabaseSync(path.join(root, "downcity.db"));
  configuration.exec("CREATE TABLE settings(value TEXT); CREATE TABLE case_sessions(session_id TEXT,workspace_id TEXT,sequence INTEGER,data TEXT); CREATE TABLE case_participants(session_id TEXT,participant_id TEXT,data TEXT); CREATE TABLE case_records(record_id TEXT,session_id TEXT,sequence INTEGER,data TEXT);");
  const session_id = "10000000-0000-4000-a000-000000000001";
  const case_id = "20000000-0000-4000-a000-000000000001";
  configuration.prepare("INSERT INTO case_sessions VALUES(?,?,1,?)").run(case_id, "missing-workspace", JSON.stringify({ session_id: case_id, title: "Case", archived: true }));
  configuration.prepare("INSERT INTO case_participants VALUES(?,?,?)").run(case_id, "participant", JSON.stringify({ actor_id: "agent", kind: "agent", work_id: session_id }));
  const record = { author: { kind: "human", id: "local" }, text: "shared record", created_at: 5, kind: "message", recipients: ["participant"] };
  configuration.prepare("INSERT INTO case_records VALUES(?,?,1,?)").run("case-record", case_id, JSON.stringify(record));
  configuration.close();
  const storage_root_path = path.join(root, "agents", "agent");
  const lease = await acquire_agent_session_storage({ agent_id: "agent", database_path: path.join(storage_root_path, "sessions.db"), allow_create: true }, false);
  const storage = new AgentSessionStorage({ files: {}, attachments: {}, agent_id: "agent", session_id, workspace_id: "missing-workspace", origin: { type: "work", category: "work" }, storage_root_path, lease });
  await storage.initialize();
  const attachment = path.join(storage_root_path, "session-files", session_id, "attachments", "hello.txt"); fs.mkdirSync(path.dirname(attachment), { recursive: true }); fs.writeFileSync(attachment, "attachment");
  await storage.create_message({ message_id: "private-message", session_id, revision: 1, role: "user", created_at: 10, updated_at: 10,
    parts: [{ part_id: "text", sequence: 1, type: "text", text: "private body" }, { part_id: "file", sequence: 2, type: "file", url: attachment, media_type: "text/plain", filename: "hello.txt" }] });
  await storage.dispose(); await lease.release();
  return { session_id, case_id, attachment };
}

test("暂存转换与发布保留Case私有范围、独立归档和缺失环境的可读性", async t => {
  const root = temporary(t); const ids = await fixture(root);
  const preview = await convert_work_history(root, { batch_parent: path.join(root, "batches"), manifests: [] });
  assert.equal(preview.status, "verified"); assert.equal(preview.messages, 1); assert.equal(preview.case_records, 1); assert.equal(preview.attachments.length, 1);
  assert.equal(fs.existsSync(path.join(root, "works", "sessions.db")), false);
  const stage = new WorkStore({ workspace_id: "*", database_path: path.join(preview.batch, "works", "sessions.db"), readonly: true });
  try {
    assert.equal((await stage.page({ kind: "directory", page: { archived: false } }, human)).total, 0);
    assert.equal((await stage.page({ kind: "directory", page: { archived: true } }, human)).total, 1);
    const shared = await stage.page({ kind: "conversation", work_id: ids.case_id, page: {} }, human);
    assert.deepEqual(shared.items.map(item => item.message.parts[0].text), ["shared record"]);
    const private_page = await stage.page({ kind: "messages", work_id: ids.case_id, branch_id: ids.session_id, page: {} }, human);
    assert.equal(private_page.items[0].parts[0].text, "private body");
    assert.match(private_page.items[0].parts[1].url, /\/works\/.*\/attachments\//u);
  } finally { await stage.close(); }
  fs.writeFileSync(path.join(root, "works-conversion.pending"), JSON.stringify({ root_path: root, batch: preview.batch, target_hash: preview.target_hash }));
  const browser = new LocalWorkBrowser(root);
  await assert.rejects(browser.store(), /work_storage_conversion_incomplete/);
  await browser.close();
  const result = await convert_work_history(root, { resume: preview.batch });
  assert.equal(result.status, "converted");
  assert.equal(fs.existsSync(path.join(root, "works-conversion.pending")), false);
  const reader = new LocalWorkBrowser(root);
  try { const view = await reader.read("agent", ids.session_id); assert.equal(view.archived, true); assert.equal((await view.messages()).total, 1); }
  finally { await reader.close(); }
  assert.equal((await convert_work_history(root)).status, "converted");
  assert.equal(fs.readFileSync(ids.attachment, "utf8"), "attachment");
});

test("既有v1Work及其创建回执保留，未知来源格式不会发布", async t => {
  const root = temporary(t); await fixture(root);
  const directory = path.join(root, "workspaces", "existing", "work"); fs.mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, "canonical.sqlite"));
  db.exec(fs.readFileSync(new URL("./fixtures/work-v1-schema.sql", import.meta.url), "utf8"));
  db.exec("PRAGMA application_id=1145263947; PRAGMA user_version=1;");
  db.prepare("INSERT INTO work_storage VALUES(1,'existing',1,1)").run();
  db.prepare("INSERT INTO works VALUES('existing-work','existing','local','Kept','existing-branch','existing-branch',1)").run();
  db.prepare("INSERT INTO branches VALUES('existing-branch','existing-work','agent',1,'paused','test',?,NULL,0,NULL,NULL,?,NULL,NULL)").run(JSON.stringify(grant), JSON.stringify({ v: 2, session_id: "existing-branch", type: "work", kind: "work", created_at: 1, updated_at: 1 }));
  db.prepare("INSERT INTO operations VALUES('creation','digest',?)").run(JSON.stringify({ work_id: "existing-work" })); db.close();
  const result = await convert_work_history(root, { batch_parent: path.join(root, "batches"), manifests: [] });
  assert.equal(result.existing_works, 1);
  const store = new WorkStore({ workspace_id: "existing", database_path: path.join(result.batch, "works", "sessions.db"), readonly: true });
  try { assert.equal((await store.created_work("creation", human)).title, "Kept"); }
  finally { await store.close(); }
  const source = new DatabaseSync(path.join(root, "agents", "agent", "sessions.db")); source.exec("PRAGMA user_version=99"); source.close();
  await assert.rejects(convert_work_history(root, { batch_parent: path.join(root, "batches"), manifests: [] }), /work_conversion_agent_format_unknown/);
  assert.equal(fs.existsSync(path.join(root, "works", "sessions.db")), false);
});

test("读取旧历史不启动模型；明确发送后在同一分支连续对话，旧消息保持不变", async t => {
  const { City, Agent, Workspace } = await import("../packages/city/bin/index.js");
  const { create_local_work_host } = await import("../packages/city/bin/local/index.js");
  const root = temporary(t); const ids = await fixture(root);
  const converted = await convert_work_history(root, { apply: true, batch_parent: path.join(root, "batches"), manifests: [] });
  let calls = 0;
  const model = { id: "controlled", context_window: 128000, async stream(input) {
    if (!JSON.stringify(input).includes("You generate minimal")) calls++;
    return new ReadableStream({ start(controller) {
      controller.enqueue({ type: "model_start", request_id: crypto.randomUUID(), model_id: "controlled" });
      controller.enqueue({ type: "text_start", content_id: "answer" });
      controller.enqueue({ type: "text_delta", content_id: "answer", delta: "new answer" });
      controller.enqueue({ type: "text_finish", content_id: "answer" });
      controller.enqueue({ type: "model_usage", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } });
      controller.enqueue({ type: "model_finish", finish_reason: "stop" }); controller.close();
    } });
  } };
  const agent = new Agent({ id: "agent", model });
  const workspace = new Workspace({ id: "missing-workspace", path: root });
  let city;
  city = new City({ name: "test", agents: [agent], workspaces: [workspace], work: create_local_work_host({ root_path: root, get_agent: id => city.agents.get(id), require_workspace: async () => workspace, assert_available() {} }) }).host;
  try {
    const work = city.workspace(workspace.id).sessions("local").get(ids.case_id);
    const before = await work.messages(ids.session_id);
    assert.equal(await work.loaded_execution(ids.session_id), null);
    assert.equal(calls, 0);
    const resumed = await work.resume_history(ids.session_id, grant, "resume-first");
    assert.equal(resumed.state, "preparing"); assert.equal(calls, 0);
    for (let index = 0; index < 2; index++) {
      const sent = await work.send(`new message ${index}`, { operation_key: `new-${index}`, source_branch_id: ids.session_id, targets: [{ branch_id: ids.session_id, generation: 1 }] });
      assert.equal((await sent.accepted[0].turn.finished).success, true);
    }
    assert.equal(calls, 2);
    const after = await work.messages(ids.session_id);
    assert.deepEqual(after.slice(0, before.length), before);
    assert.equal(after.filter(message => message.role === "user").length, 3);
    assert.equal((await work.snapshot()).work.archived, 0);
    assert.ok(await work.loaded_execution(ids.session_id));
  } finally { await city.close(); }
});

test("绑定Work宿主后显式Chat仍由Agent创建、读取、列表及连续执行", async t => {
  const { City, Agent, Workspace } = await import("../packages/city/bin/index.js");
  const { create_local_work_host } = await import("../packages/city/bin/local/index.js");
  const root = temporary(t);
  let calls = 0;
  const model = { id: "controlled-chat", context_window: 128000, async stream(input) {
    if (!JSON.stringify(input).includes("You generate minimal")) calls++;
    return new ReadableStream({ start(controller) {
      controller.enqueue({ type: "model_start", request_id: crypto.randomUUID(), model_id: "controlled-chat" });
      controller.enqueue({ type: "text_start", content_id: "answer" });
      controller.enqueue({ type: "text_delta", content_id: "answer", delta: "chat answer" });
      controller.enqueue({ type: "text_finish", content_id: "answer" });
      controller.enqueue({ type: "model_usage", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } });
      controller.enqueue({ type: "model_finish", finish_reason: "stop" }); controller.close();
    } });
  } };
  const agent = new Agent({ id: "agent", model });
  const workspace = new Workspace({ id: "agent-main:agent", path: root });
  let city;
  city = new City({ name: "test", agents: [agent], workspaces: [workspace], work: create_local_work_host({ root_path: root,
    get_agent: id => city.agents.get(id), require_workspace: async () => workspace, assert_available() {} }) }).host;
  try {
    const chat = await agent.sessions.create({ workspace, type: "chat", kind: "desktop" });
    assert.equal(chat.type, "chat"); assert.equal(chat.kind, "desktop");
    assert.equal(calls, 0);
    assert.equal((await agent.sessions.get(chat.id, "chat", { workspace })).id, chat.id);
    assert.equal((await agent.sessions.read(chat.id, "chat")).metadata.type, "chat");
    assert.equal((await agent.sessions.read_metadata([{ session_id: chat.id, type: "chat" }]))[0].metadata.type, "chat");
    assert.deepEqual((await agent.sessions.list({ type: "chat" })).items.map(item => item.id), [chat.id]);
    for (let index = 0; index < 2; index++) {
      const turn = await chat.prompt({ query: `chat message ${index}` });
      const result = await turn.finished;
      assert.equal(result.success, true, JSON.stringify(result));
    }
    assert.equal(calls, 2);
    const page = await (await agent.sessions.read(chat.id, "chat")).messages();
    assert.equal(page.items.filter(message => message.role === "user").length, 2);
    assert.equal(fs.existsSync(path.join(root, "works", "sessions.db")), false, "Chat不创建隐式Work或Work副本");
  } finally { await city.close(); }
});

test("离线Work转换保留原生Chat与主指针，不复制为Work", async t => {
  const root = temporary(t); await fixture(root);
  const storage_root_path = path.join(root, "agents", "agent");
  const lease = await acquire_agent_session_storage({ agent_id: "agent", database_path: path.join(storage_root_path, "sessions.db") }, false);
  const session_id = "30000000-0000-4000-a000-000000000001";
  const chat = new AgentSessionStorage({ files: {}, agent_id: "agent", session_id, type: "chat", kind: "desktop",
    workspace_id: "agent-main:agent", storage_root_path, lease });
  await chat.initialize();
  await chat.create_message({ message_id: "chat-message", session_id, revision: 1, role: "user", created_at: 1, updated_at: 1,
    parts: [{ part_id: "chat-text", sequence: 1, type: "text", text: "Chat remains Chat" }] });
  await chat.dispose(); await lease.release();
  const source = new DatabaseSync(path.join(storage_root_path, "sessions.db"));
  source.prepare("INSERT INTO agent_variables VALUES(?,?)").run("desktop.main_chatroom", JSON.stringify(session_id)); source.close();
  const result = await convert_work_history(root, { apply: true, batch_parent: path.join(root, "batches"), manifests: [] });
  assert.equal(result.retained_chats, 1);
  const work = new DatabaseSync(path.join(root, "works", "sessions.db"), { readOnly: true });
  try {
    assert.equal(work.prepare("SELECT 1 FROM branches WHERE branch_id=?").get(session_id), undefined);
    assert.equal(work.prepare("SELECT 1 FROM messages WHERE message_id='chat-message'").get(), undefined);
  } finally { work.close(); }
  const { AgentSessionBrowser } = await import("../packages/agent/bin/index.js");
  const browser = new AgentSessionBrowser({ agent_id: "agent", storage_root_path });
  try {
    assert.equal(await browser.variables.get("desktop.main_chatroom"), session_id);
    assert.equal((await (await browser.get(session_id, "chat")).messages()).items[0].parts[0].text, "Chat remains Chat");
  } finally { await browser.dispose(); }
});
