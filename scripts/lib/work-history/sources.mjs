/** 离线来源清单与旧迁移链核对；只读原库，不按标题或时间猜测合并。 */
import { createHash as create_hash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { snapshot_file, digest } from "../session-v7-database.mjs";

/** 所有目录遍历拒绝符号链接，防止把数据根以外内容当成迁移来源。 */
export function walk_files(directory) {
  if (!fs.existsSync(directory)) return [];
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error("work_conversion_symlink_source");
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walk_files(filename));
    else if (entry.isFile()) result.push(filename);
  }
  return result;
}
export function open_source(filename) {
  const db = new DatabaseSync(filename, { readOnly: true });
  db.exec("PRAGMA query_only=ON; BEGIN;");
  return db;
}
/** 完整SQL逻辑指纹包含所有表，异常不打印正文或配置。 */
export function fingerprint(filename) {
  const db = open_source(filename);
  const hash = create_hash("sha256");
  try {
    if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok" || db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("work_conversion_source_integrity_failed");
    hash.update(JSON.stringify([db.prepare("PRAGMA application_id").get(), db.prepare("PRAGMA user_version").get()]));
    const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    hash.update(JSON.stringify(schema));
    const quote = value => `"${value.replaceAll('"', '""')}"`;
    for (const { name } of schema.filter(row => row.type === "table")) {
      hash.update(JSON.stringify(name));
      const columns = db.prepare(`PRAGMA table_info(${quote(name)})`).all();
      const primary = columns.filter(column => column.pk).sort((a,b) => a.pk-b.pk);
      const order = (primary.length ? primary : columns).map(column => quote(column.name)).join(",");
      for (const row of db.prepare(`SELECT * FROM ${quote(name)} ORDER BY ${order}`).iterate()) hash.update(`${JSON.stringify(row)}\n`);
    }
    return hash.digest("hex");
  } finally { db.close(); }
}

/** 先确定v14权威身份；分区必须被旧清单和当前消息集合同时证明已经承接。 */
export function inventory(root_path, manifests) {
  const agents = [];
  for (const entry of fs.readdirSync(path.join(root_path, "agents"), { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error("work_conversion_symlink_agent");
    const filename = path.join(root_path, "agents", entry.name, "sessions.db");
    if (!entry.isDirectory() || !fs.existsSync(filename)) continue;
    const db = open_source(filename);
    try {
      if (db.prepare("PRAGMA user_version").get().user_version !== 14) throw new Error("work_conversion_agent_format_unknown");
      agents.push({ agent_id: entry.name, filename, sessions: db.prepare("SELECT * FROM sessions ORDER BY session_key").all(), variables: db.prepare("SELECT * FROM agent_variables").all(),
        message_ids: new Set(db.prepare("SELECT message_id FROM messages").all().map(row => row.message_id)) });
    } finally { db.close(); }
  }
  const old_paths = agents.flatMap(agent => ["sessions", "archived-sessions"].flatMap(partition => walk_files(path.join(root_path, "agents", agent.agent_id, partition)))).filter(filename => /\/(?:sessions|archived-sessions)\/.*\/session\.db$/u.test(filename));
  const superseded = [];
  if (old_paths.length) {
    const [v8, v9] = manifests.map(filename => JSON.parse(fs.readFileSync(filename, "utf8")));
    if (v8.status !== "ready" || v9.status !== "ready" || v8.root_path !== v9.root_path) throw new Error("work_conversion_prior_manifest_not_ready");
    const sources = new Map(v8.agents.flatMap(agent => agent.sources.map(source => [source.relative_path, source])));
    const identities = new Map(v9.agents.flatMap(agent => agent.identities.map(identity => [`${identity.agent_id}:${identity.source_storage_id}`, identity])));
    for (const filename of old_paths) {
      const relative_path = path.relative(root_path, filename);
      const source = sources.get(relative_path);
      const identity = source && identities.get(`${source.agent_id}:${source.storage_id}`);
      const agent = agents.find(agent => agent.agent_id === source?.agent_id);
      if (!identity || !agent || !agent.sessions.some(session => session.session_id === identity.session_id)) throw new Error("work_conversion_prior_identity_missing");
      if (snapshot_file(filename).fingerprint !== source.source_fingerprint) throw new Error("work_conversion_superseded_source_changed");
      const db = open_source(filename);
      let ids;
      try { ids = db.prepare("SELECT message_id FROM messages").all().map(row => row.message_id); }
      finally { db.close(); }
      if (ids.some(id => !agent.message_ids.has(id))) throw new Error("work_conversion_superseded_message_missing");
      superseded.push({ filename, relative_path, agent_id: source.agent_id, old_session_id: source.session_id, session_id: identity.session_id, fingerprint: source.source_fingerprint, messages: ids.length });
    }
  }
  const workspace_root = path.join(root_path, "workspaces");
  const work_paths = fs.existsSync(workspace_root) ? fs.readdirSync(workspace_root).flatMap(name => walk_files(path.join(workspace_root, name, "work"))).filter(filename => filename.endsWith("/work/canonical.sqlite")) : [];
  const configuration = path.join(root_path, "downcity.db");
  const sources = [...agents.map(agent => agent.filename), ...old_paths, ...work_paths, configuration];
  return { agents, superseded, work_paths, configuration, sources, source_digest: digest(sources.map(filename => [path.relative(root_path, filename), fingerprint(filename)])) };
}
