/**
 * 单 Downtown 升级的跨库写入清单。只在独占 root 租约下运行。
 * 准备阶段不写 Agent。发布或恢复时只接受前值和后值，遇到人工编辑立即停止。
 */
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { decode_agent_document, encode_agent_document } from '../../AgentDocument.js';
import type { prepare_channel_migration } from './ChannelMigration.js';
import { get_local_agent_path } from './LocalPaths.js';

const session_prefix = 'downcity.internal.session-model:';
const change = z.strictObject({
  /** 升级前原始文本，回退时逐字节恢复。 */
  before: z.string(),
  /** 完成身份转换后的完整文本。 */
  after: z.string(),
});
export const agent_changes = z.array(z.strictObject({
  /** 仅限已登记的单段 Agent 标识。 */
  agent_id: z.string().min(1).regex(/^[^/\\\0]+$/).refine(id => id !== '.' && id !== '..'),
  /** 原文件名，不做 Agent 文档格式迁移。 */
  filename: z.enum(['agent.toml', 'agent.json']),
  /** 没有模型覆盖项时不重新序列化配置。 */
  document: change.optional(),
  /** 仅包含系统保留的 Session 模型变量。 */
  sessions: z.array(change.extend({ key: z.string().startsWith(session_prefix) })),
}));

/** 拒绝链接及非普通文件，缺失与路径错误分开处理。 */
function regular(filename: string) {
  const entry = lstatSync(filename, { throwIfNoEntry: false });
  if (entry && !entry.isFile()) throw Error('migration_invalid_file');
  return Boolean(entry);
}

function directory(root: string, id: string) {
  const location = get_local_agent_path(root, agent_changes.element.shape.agent_id.parse(id));
  for (const folder of [path.dirname(location), location]) {
    if (!lstatSync(folder).isDirectory()) throw Error('migration_invalid_agent_directory');
  }
  return location;
}

/** 按仓储的两种现有编码读取 execution，保留说明、扩展及非模型配置。 */
function convert_document(before: string, toml: boolean, migration: ReturnType<typeof prepare_channel_migration>) {
  const fields = toml ? decode_agent_document(before) : JSON.parse(before);
  const encoded = toml && fields.execution_json !== undefined;
  if (encoded && fields.execution !== undefined) throw Error('migration_duplicate_execution');
  const execution = encoded ? JSON.parse(fields.execution_json) : fields.execution;
  if (!execution || (execution.model === undefined && execution.models === undefined)) return;
  const next = migration.execution(execution);
  if (isDeepStrictEqual(next, execution)) return;
  if (encoded) fields.execution_json = JSON.stringify(next);
  else fields.execution = next;
  if (!toml) return { before, after: JSON.stringify(fields, null, 2) + '\n' };
  const { instructions, ...metadata } = fields;
  if (typeof instructions !== 'string') throw Error('migration_missing_instructions');
  const after = encode_agent_document(metadata, instructions);
  if (!isDeepStrictEqual(structuredClone(decode_agent_document(after)), structuredClone(fields))) throw Error('migration_agent_roundtrip');
  return { before, after };
}

export function prepare_agent_changes(root: string, ids: string[], migration: ReturnType<typeof prepare_channel_migration>) {
  return agent_changes.parse(ids.map(agent_id => {
    const folder = directory(root, agent_id);
    const filename = regular(path.join(folder, 'agent.toml')) ? 'agent.toml' : 'agent.json';
    const file = path.join(folder, filename);
    if (!regular(file)) throw Error('migration_missing_agent');
    const document = convert_document(readFileSync(file, 'utf8'), filename === 'agent.toml', migration);
    const sessions: z.infer<typeof agent_changes>[number]['sessions'] = [];
    const database = path.join(folder, 'sessions.db');
    if (regular(database)) {
      const db = new DatabaseSync(database, { readOnly: true });
      try {
        const rows = db.prepare('SELECT key, value FROM agent_variables WHERE key GLOB ?');
        for (const { key, value } of rows.iterate(session_prefix + '*')) {
          if (typeof key !== 'string' || typeof value !== 'string') throw Error('migration_invalid_session');
          const selected = JSON.parse(value);
          const next = migration.session(selected);
          if (!isDeepStrictEqual(next, selected)) sessions.push({ key, before: value, after: JSON.stringify(next) });
        }
      } finally { db.close(); }
    }
    return { agent_id, filename, document, sessions };
  }));
}

/** 可重入的正向提交和逆向恢复。只改指定行，不替换正在使用的 SQLite 文件。 */
export function apply_agent_changes(root: string, input: unknown, destination: 'before' | 'after') {
  for (const agent of agent_changes.parse(input)) {
    const folder = directory(root, agent.agent_id);
    const file = path.join(folder, agent.filename);
    const doc = agent.document;
    if (doc) {
      if (!regular(file)) throw Error('migration_missing_agent');
      const current = readFileSync(file, 'utf8');
      if (current !== doc.before && current !== doc.after) throw Error('migration_agent_conflict');
      if (current !== doc[destination]) {
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
          writeFileSync(temporary, doc[destination], { mode: 0o600, flag: 'wx', flush: true });
          renameSync(temporary, file);
        } finally { rmSync(temporary, { force: true }); }
      }
    }
    if (!agent.sessions.length) continue;
    const database = path.join(folder, 'sessions.db');
    if (!regular(database)) throw Error('migration_missing_sessions');
    const db = new DatabaseSync(database);
    try {
      db.exec('BEGIN IMMEDIATE');
      const update = db.prepare('UPDATE agent_variables SET value=? WHERE key=? AND value IN (?,?)');
      for (const item of agent.sessions) {
        if (update.run(item[destination], item.key, item.before, item.after).changes !== 1) throw Error('migration_session_conflict');
      }
      db.exec('COMMIT');
    } finally { db.close(); }
  }
}
