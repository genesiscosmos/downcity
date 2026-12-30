/**
 * 把已停写的本地 Downtown 快照合并到空的、已建好表的暂存库。
 * 只处理本地 AI 用量和终态结算，不导入远程账单。调用方在发布前独占暂存库。
 * 所有来源共用一个目标事务；失败后可从相同快照重新开始。
 */
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

const tables = ['service_ai_usage_records', 'service_ai_settlement_jobs'] as const;

/** 按目标列名读取，避免列顺序变化造成错位；未知列必须显式处理。 */
function columns(database: DatabaseSync, table: typeof tables[number]) {
  const names = database.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name)).sort();
  if (!names.includes('usage_id') || names.some(name => !/^[a-z_]+$/.test(name))) throw Error('usage_migration_unknown_schema');
  return names;
}

/** 大整数不能经 JS Number 中转，写入后逐项比对原始记录而非只看总数。 */
function copy_table(source: DatabaseSync, target: DatabaseSync, table: typeof tables[number]) {
  const names = columns(target, table);
  if (!isDeepStrictEqual(names, columns(source, table))) throw Error('usage_migration_schema_mismatch');
  const fields = names.join(',');
  const rows = source.prepare(`SELECT ${fields} FROM ${table}`);
  const insert = target.prepare(`INSERT INTO ${table} (${fields}) VALUES (${names.map(() => '?').join(',')})`);
  const check = target.prepare(`SELECT ${fields} FROM ${table} WHERE usage_id = ?`);
  rows.setReadBigInts(true);
  check.setReadBigInts(true);
  let count = 0;
  for (const row of rows.iterate()) {
    if (typeof row.usage_id !== 'string' || !row.usage_id) throw Error('usage_migration_invalid_id');
    if (table === 'service_ai_settlement_jobs' && row.status !== 'completed' && row.status !== 'rejected') {
      throw Error('usage_migration_unfinished_settlement');
    }
    if (check.get(row.usage_id)) throw Error('usage_migration_duplicate_id');
    insert.run(...names.map(name => row[name]!));
    if (!isDeepStrictEqual(row, check.get(row.usage_id))) throw Error('usage_migration_data_mismatch');
    count++;
  }
  return count;
}

/** 仅接受明确列出的快照，缺失文件或表都不得静默当作空历史。 */
export function stage_usage_history(target: DatabaseSync, snapshots: readonly string[]) {
  const counts = { service_ai_usage_records: 0, service_ai_settlement_jobs: 0 };
  target.exec('BEGIN IMMEDIATE');
  try {
    for (const table of tables) {
      if (target.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) throw Error('usage_migration_not_empty');
    }
    for (const path of snapshots) {
      const source = new DatabaseSync(path, { readOnly: true });
      try {
        source.exec('BEGIN');
        for (const table of tables) counts[table] += copy_table(source, target, table);
      } finally { source.close(); }
    }
    for (const table of tables) {
      if (target.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n !== counts[table]) throw Error('usage_migration_count_mismatch');
    }
    target.exec('COMMIT');
    return counts;
  } catch (error) {
    target.exec('ROLLBACK');
    throw error;
  }
}
