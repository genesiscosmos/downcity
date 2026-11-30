/** 将已核实快照转换为唯一Work事实源；不创建执行、消费、merge或恢复中的Turn。 */
import fs from "node:fs";
import path from "node:path";
import { createHash as create_hash } from "node:crypto";
import { decode_session_message } from "../../../packages/agent/bin/session/storage/SessionStorageCodec.js";
import { open_source } from "./sources.mjs";
import { WORK_APPLICATION_ID, WORK_SCHEMA_SQL, WORK_SCHEMA_VERSION } from "../../../packages/agent/bin/work/storage/WorkSchema.js";
import { work_digest } from "../../../packages/agent/bin/work/storage/WorkDatabase.js";

/** 对新生成的记录稳定分配UUID，重试不会产生不同身份。原有UUID直接保留。 */
export function stable_id(value) {
  const hex = create_hash("sha256").update(value).digest("hex");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}
const human = { kind: "human", user_id: "local" };
const grant = { execute: false, tool_names: [], write_resources: false, read_branches: [], invite_agents: [], merge_scopes: [], input_budget: 0 };
function insert_row(db, table, row) {
  const columns = Object.keys(row);
  if (columns.some(name => !/^[a-z_]+$/u.test(name)) || !/^[a-z_]+$/u.test(table)) throw new Error("work_conversion_column_invalid");
  db.prepare(`INSERT INTO ${table}(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`).run(...Object.values(row));
}
function source_reference(db, key, work_id, branch_id, body) {
  db.prepare("INSERT INTO legacy_sources VALUES(?,?,?,?)").run(key, work_id, branch_id, JSON.stringify(body));
}
function work_row(db, work_id, workspace_id, title, created_at, archived) {
  insert_row(db, "works", { work_id, workspace_id, owner_id: "local", title: title ?? "", main_branch_id: work_id, focus_branch_id: work_id, created_at, archived: Number(Boolean(archived)), historical: 1 });
}
function branch_row(db, work_id, branch_id, agent_id, metadata, scope) {
  insert_row(db, "branches", { branch_id, work_id, agent_id, generation: 1, state: "paused", scope, grant_json: JSON.stringify(grant), head: null, context_revision: 0, checkpoint_id: null, return_to: null,
    metadata: JSON.stringify(metadata), instruction: null, execution_profile: null });
}
function message_row(db, work_id, branch_id, agent_id, message, visible) {
  insert_row(db, "messages", { message_id: message.message_id, work_id, branch_id, agent_id: message.role === "agent" ? agent_id : null, revision: message.revision, sealed: message.role === "user" || message.state === "done" && message.stable_part_sequence === message.parts.length ? 1 : 0, body: JSON.stringify(message), created_at: message.created_at });
  insert_row(db, "branch_messages", { branch_id, message_id: message.message_id, position: message.sequence, turn_id: message.turn_id ?? null, inherited: 0 });
  if (visible) db.prepare("INSERT INTO events(work_id,branch_id,kind,reference_id,created_at) VALUES(?,?,?,?,?)").run(work_id, branch_id, message.role === "agent" ? "agent_message" : "user_message", message.message_id, message.created_at);
}
/** v1Work完整导入；全局event序号只重排索引，引用中的sequence同步映射。 */
function import_work(db, filename, rewrite, receipt) {
  const source = open_source(filename);
  try {
    if (source.prepare("PRAGMA application_id").get().application_id !== WORK_APPLICATION_ID || source.prepare("PRAGMA user_version").get().user_version !== 1) throw new Error("work_conversion_existing_format_unknown");
    const expected = fs.readFileSync(new URL("../../fixtures/work-v1-schema.sql", import.meta.url), "utf8").replace(/^--.*$/gmu, "").replace(/\s+/gu, "").replaceAll(";", "");
    const actual = source.prepare("SELECT sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY rowid").all().map(row => row.sql).join("").replace(/\s+/gu, "").replaceAll(";", "");
    if (actual !== expected) throw new Error("work_conversion_v1_schema_mismatch");
    const workspace_id = source.prepare("SELECT workspace_id FROM work_storage").get().workspace_id;
    const tables = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='work_storage' ORDER BY rowid").all().map(row => row.name);
    const offset = Number(db.prepare("SELECT COALESCE(MAX(sequence),0) n FROM events").get().n);
    for (const table of tables) for (const row of source.prepare(`SELECT * FROM ${table}`).all()) {
      if (table === "works") receipt.existing_works++;
      if (table === "events") row.sequence += offset;
      if (table === "pending_context") row.sequence += offset;
      if (table === "operations") row.operation_key = JSON.stringify([workspace_id, row.operation_key]);
      if (["merge_commits"].includes(table)) { const value = JSON.parse(row.body); if (typeof value.sequence === "number") value.sequence += offset; row.body = JSON.stringify(value); }
      if (table === "messages") row.body = JSON.stringify(rewrite(JSON.parse(row.body), row.work_id));
      insert_row(db, table, row);
    }
    // 旧操作摘要若包含提交sequence，则输入不变；原命令只会重读准确回执，不重放执行。
  } finally { source.close(); }
}
/** 全部表在一个暂存事务写入；FK在提交前统一核对。 */
export function import_history(db, input, rewrite, receipt) {
  db.exec(WORK_SCHEMA_SQL);
  db.prepare("INSERT INTO work_storage VALUES(1,'local',?,?)").run(WORK_SCHEMA_VERSION, Date.now());
  db.exec(`PRAGMA application_id=${WORK_APPLICATION_ID}; PRAGMA user_version=${WORK_SCHEMA_VERSION};`);
  db.exec("BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON;");
  try {
    for (const filename of input.work_paths) import_work(db, filename, rewrite, receipt);
    const config = open_source(input.configuration);
    let cases, participants, records;
    try {
      const has_cases = Boolean(config.prepare("SELECT 1 FROM sqlite_master WHERE name='case_sessions'").get());
      cases = has_cases ? config.prepare("SELECT * FROM case_sessions ORDER BY rowid").all().map(row => ({ ...row, data: JSON.parse(row.data) })) : [];
      participants = has_cases ? config.prepare("SELECT * FROM case_participants ORDER BY rowid").all().map(row => ({ ...row, data: JSON.parse(row.data) })) : [];
      records = has_cases ? config.prepare("SELECT * FROM case_records ORDER BY session_id,sequence").all().map(row => ({ ...row, data: JSON.parse(row.data) })) : [];
      for (const row of cases) {
        const first = participants.find(p => p.session_id === row.session_id && p.data.kind === "agent");
        if (!first) throw new Error("work_conversion_case_agent_missing");
        const when = records.find(record => record.session_id === row.session_id)?.data.created_at ?? 0;
        work_row(db, row.session_id, row.workspace_id, row.data.title, when, row.data.archived);
        branch_row(db, row.session_id, row.session_id, first.data.actor_id, { v: 2, session_id: row.session_id, agent_id: first.data.actor_id, workspace_id: row.workspace_id, type: "work", kind: "work", created_at: when, updated_at: when, legacy_case: row.data }, "历史Case共同记录");
        source_reference(db, `case:${row.session_id}`, row.session_id, row.session_id, { ...row.data });
      }
      // 所有非正文操作事实保存在来源映射中；正文仅在canonical messages。
      for (const { name } of config.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'case_%'").all()) {
        if (["case_sessions", "case_records"].includes(name)) continue;
        for (const [index, row] of config.prepare(`SELECT * FROM ${name}`).all().entries()) {
          const work_id = row.session_id ?? null;
          source_reference(db, `audit:${name}:${index}`, cases.some(c => c.session_id === work_id) ? work_id : null, null, row);
        }
      }
    } finally { config.close(); }
    const links = new Map();
    for (const participant of participants) {
      const value = participant.data;
      if (!value.work_id) continue;
      const identity = `${value.actor_id}:${value.work_id}`;
      if (links.has(identity) && links.get(identity) !== participant.session_id) throw new Error("work_conversion_case_link_ambiguous");
      const agent = input.agents.find(agent => agent.agent_id === value.actor_id);
      const session = agent?.sessions.find(session => session.session_id === value.work_id);
      const target = cases.find(c => c.session_id === participant.session_id);
      if (!session || session.workspace_id !== target?.workspace_id) throw new Error("work_conversion_case_link_missing");
      links.set(identity, participant.session_id);
    }
    for (const agent of input.agents) {
      const source = open_source(agent.filename);
      try {
        const read_messages = source.prepare("SELECT * FROM messages WHERE session_key=? ORDER BY sequence");
        const read_parts = source.prepare("SELECT * FROM message_parts WHERE session_key=? AND message_id=? ORDER BY sequence");
        for (const session of agent.sessions) {
          // Chat由Agent集合拥有；统一Work目录不能改变其类型或复制正文。
          if (session.type === "chat") {
            source_reference(db, `chat:${agent.agent_id}:${session.session_id}`, null, null, { agent_id: agent.agent_id, session_id: session.session_id, type: "chat" });
            receipt.retained_chats = (receipt.retained_chats ?? 0) + 1;
            continue;
          }
          const branch_id = session.session_id;
          const work_id = links.get(`${agent.agent_id}:${branch_id}`) ?? branch_id;
          const workspace_id = session.workspace_id || `agent-main:${agent.agent_id}`;
          const shared_case = links.has(`${agent.agent_id}:${branch_id}`);
          if (!shared_case) work_row(db, work_id, workspace_id, session.title, session.created_at, session.archived);
          const configuration = source.prepare("SELECT * FROM session_configuration WHERE session_key=?").get(session.session_key);
          const relations = JSON.parse(session.relations);
          const metadata = { v: 2, session_id: branch_id, agent_id: agent.agent_id, workspace_id, type: "work", kind: "work", created_at: session.created_at, updated_at: session.updated_at,
            title: session.title, timezone: session.timezone, ...relations, legacy_session: session, ...(configuration ? { approval_mode: configuration.approval_mode } : {}) };
          branch_row(db, work_id, branch_id, agent.agent_id, metadata, "离线转换的原始会话历史");
          source_reference(db, `session:${agent.agent_id}:${branch_id}`, work_id, branch_id, { session, configuration });
          for (const row of read_messages.iterate(session.session_key)) {
            let decoded;
            try { decoded = decode_session_message(row, read_parts.all(session.session_key, row.message_id), branch_id); }
            catch { throw new Error(`work_conversion_codec_failed:${agent.agent_id}:${branch_id}:${row.message_id}`); }
            const message = rewrite(decoded, work_id);
            message_row(db, work_id, branch_id, agent.agent_id, message, !shared_case);
            // 转换后逐条codec对象摘要对账；只容许经核对的附件URL变更。
            const stored = JSON.parse(db.prepare("SELECT body FROM messages WHERE message_id=?").get(message.message_id).body);
            if (work_digest(stored) !== work_digest(message)) throw new Error("work_conversion_message_digest_mismatch");
            receipt.messages++; receipt.parts += message.parts.length;
          }
          receipt.sessions++; receipt.archived_sessions += Number(Boolean(session.archived));
        }
        const pointer = agent.variables.find(variable => variable.key === "desktop.main_chatroom");
        if (pointer) {
          const session_id = JSON.parse(pointer.value);
          const selected = agent.sessions.find(session => session.session_id === session_id);
          if (selected?.type === "chat") continue;
          const target = db.prepare("SELECT work_id FROM branches WHERE branch_id=? AND agent_id=?").get(session_id, agent.agent_id);
          if (!target) throw new Error("work_conversion_primary_missing");
          source_reference(db, `primary:${agent.agent_id}`, target.work_id, session_id, { key: pointer.key, session_id });
        }
      } finally { source.close(); }
    }
    for (const row of records) {
      const original = row.data;
      const branch_id = row.session_id;
      const role = original.author.kind === "agent" ? "agent" : "user";
      const message = { message_id: row.record_id, session_id: branch_id, sequence: row.sequence, revision: 1, role, created_at: original.created_at, updated_at: original.created_at,
        parts: [{ part_id: stable_id(`case-part:${row.record_id}`), sequence: 1, type: "text", text: original.text }], ...(role === "agent" ? { state: "done", stable_part_sequence: 1 } : {}) };
      message_row(db, row.session_id, branch_id, original.author.id, message, true);
      const { text: _text, ...provenance } = original;
      source_reference(db, `case-record:${row.record_id}`, row.session_id, branch_id, provenance);
    }
    for (const source of input.superseded) {
      const target = db.prepare("SELECT work_id,branch_id FROM branches WHERE branch_id=? AND agent_id=?").get(source.session_id, source.agent_id);
      if (!target) {
        const session = input.agents.find(agent => agent.agent_id === source.agent_id)?.sessions.find(session => session.session_id === source.session_id);
        if (session?.type !== "chat") throw new Error("work_conversion_partition_target_missing");
        source_reference(db, `partition:${source.relative_path}`, null, null, { ...source, type: "chat" });
        continue;
      }
      source_reference(db, `partition:${source.relative_path}`, target.work_id, target.branch_id, source);
      const old_key = `old-session:${source.agent_id}:${source.old_session_id}`;
      const existing = db.prepare("SELECT branch_id FROM legacy_sources WHERE source_key=?").get(old_key);
      if (existing && existing.branch_id !== target.branch_id) throw new Error("work_conversion_old_link_ambiguous");
      if (!existing) source_reference(db, old_key, target.work_id, target.branch_id, { source: source.relative_path });
    }
    receipt.cases = cases.length; receipt.case_records = records.length;
    receipt.work_count = Number(db.prepare("SELECT COUNT(*) n FROM works").get().n);
    receipt.branch_count = Number(db.prepare("SELECT COUNT(*) n FROM branches").get().n);
    if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("work_conversion_target_foreign_key_failed");
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
