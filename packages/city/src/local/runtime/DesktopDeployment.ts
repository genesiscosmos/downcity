/**
 * Desktop 默认部署的单次转换。只有持有 root 独占租约的本机宿主可以提交。
 * 老库保持原样，SQLite 备份包含 WAL；配置事务是唯一提交点。中途退出时先恢复外部文件。
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { LocalCityData } from '../types/LocalHost.js';
import { apply_agent_changes, prepare_agent_changes } from './AgentChannelMigration.js';
import { prepare_channel_migration } from './ChannelMigration.js';
import { read_local_config } from './local_downtown_config.js';
import { open_local_runtime } from './local_downtown_runtime.js';
import { TownImageJobRepository } from '../repositories/TownImageJobRepository.js';
import { stage_usage_history } from './UsageMigration.js';

const deployed = 'desktop.model_deployment';
const pending = 'desktop.model_migration';
const previous = 'desktop.local_downtowns';
const recent = 'desktop.recent-successful-models';
const journal = z.strictObject({
  /** 本次迁移固定的本机身份。 */
  id: z.uuid(),
  /** 已落盘的受限备份目录；出现此字段才可能发生外部修改。 */
  attempt: z.string().regex(/^attempt-[a-zA-Z0-9]{6}$/).optional(),
  /** 校验回退清单，损坏时中止启动。 */
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

function ensure_directory(folder: string) {
  if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw Error('migration_invalid_directory');
}

/** 只读取旧库。曾被停用且从未启动的配置可能没有数据库。 */
async function snapshot_usage(root: string, folder: string, snapshot: unknown) {
  const copies: string[] = [];
  for (const config of read_local_config(snapshot).configs) {
    const name = z.uuid().parse(config.downtown_id.slice(6));
    const directory = path.join(root, 'downtown', name);
    if (!existsSync(directory)) continue;
    if (!lstatSync(directory).isDirectory()) throw Error('migration_invalid_source');
    const filename = path.join(directory, 'runtime.db');
    if (!lstatSync(filename).isFile()) throw Error('migration_invalid_database');
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM async_jobs WHERE status NOT IN ('succeeded','failed') LIMIT 1").get()) {
        throw Error('migration_unfinished_image_job');
      }
      const copy = path.join(folder, `${name}.db`);
      await backup(db, copy);
      copies.push(copy);
    } finally { db.close(); }
  }
  return copies;
}

/** 崩溃恢复只使用本次准备时已固定的清单；不能根据当前登录状态重新解释一半已迁移的引用。 */
function restore(data: LocalCityData, folder: string, digest: string) {
  const text = readFileSync(path.join(folder, 'snapshot.json'), 'utf8');
  if (createHash('sha256').update(text).digest('hex') !== digest) throw Error('migration_backup_changed');
  apply_agent_changes(data.root_path, JSON.parse(text).agents, 'before');
}

export async function migrate_desktop_deployment(data: LocalCityData) {
  const { root_path: root, settings } = data;
  const saved = settings.get(pending);
  const deployment = settings.get(deployed);
  if (deployment == null && saved == null && !existsSync(path.join(root, 'desktop-models.request'))) return;
  // 扩展可能提供非模型服务，不能静默降级成模型导入。先检查，再创建迁移日志和备份。
  if (data.town_connections.list().some(item => item.source === 'extension')) {
    throw Error('desktop_extension_requires_service_migration');
  }
  if (deployment != null) {
    if (saved != null) throw Error('migration_inconsistent_state');
    return;
  }
  const state = journal.parse(saved ?? { id: randomUUID() });
  const base = path.join(root, 'downtown');
  ensure_directory(base);
  const target = path.join(base, state.id);
  const archive = path.join(base, `migration-${state.id}`);
  if (saved == null && (existsSync(target) || existsSync(archive))) throw Error('migration_target_exists');
  ensure_directory(archive);
  if (state.attempt || state.digest) {
    if (!state.attempt || !state.digest) throw Error('migration_invalid_journal');
    const last = path.join(archive, state.attempt);
    restore(data, last, state.digest);
    // 仅回收已发布到目标路径、但尚未被任何运行实例使用的暂存库。
    if (existsSync(target)) renameSync(target, path.join(last, 'rolled-back'));
  }
  settings.set(pending, { id: state.id });
  const downtown_id = `local:${state.id}`;
  const channels = settings.get(previous) ?? [];
  const connections = data.town_connections.list({ include_removed: true });
  const migration = prepare_channel_migration(downtown_id, channels, connections);
  const models = settings.get('city.models');
  const history = settings.get(recent);
  const next_models = migration.models(models ?? {});
  const next_history = migration.recent(history ?? []);
  const agents = prepare_agent_changes(root, data.agents.registered_ids(), migration);
  const origins = new TownImageJobRepository(data.database).origin_endpoints();
  const unconfirmed = connections.filter(item => item.source === 'remote' && item.status === 'active'
    && !migration.referenced.has(item.downtown_id) && origins.get(item.downtown_id) !== item.url);
  const folder = mkdtempSync(path.join(archive, 'attempt-'));
  const text = JSON.stringify({ channels, models, history, agents });
  writeFileSync(path.join(folder, 'snapshot.json'), text, { flag: 'wx', mode: 0o600, flush: true });
  const digest = createHash('sha256').update(text).digest('hex');
  const copies = await snapshot_usage(root, folder, channels);
  const runtime = await open_local_runtime(folder, { downtown_id, name: 'Desktop' }, [], true);
  await runtime.dispose();
  const staged = path.join(folder, 'downtown', state.id);
  const db = new DatabaseSync(path.join(staged, 'runtime.db'));
  try { stage_usage_history(db, copies); } finally { db.close(); }
  if (existsSync(target)) throw Error('migration_target_exists');
  settings.set(pending, { id: state.id, attempt: path.basename(folder), digest });
  try {
    renameSync(staged, target);
    apply_agent_changes(root, agents, 'after');
    data.database.transaction(() => {
      // 首次发布前统一停用待确认来源，保留账号与凭据；显式启用后不再重复判断。
      for (const item of unconfirmed) data.town_connections.remove(item.downtown_id, item.revision);
      settings.set('desktop.channel_groups', channels);
      if (models != null) settings.set('city.models', next_models);
      if (history != null) settings.set(recent, next_history);
      settings.remove(previous);
      settings.remove(pending);
      settings.set(deployed, { version: 1, downtown_id });
    });
  } catch (error) {
    if (settings.get(deployed) == null) restore(data, folder, digest);
    throw error;
  }
}
