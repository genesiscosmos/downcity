/** 普通通知的作用域记录仓储。正文、排序索引、未读索引及统计由同一个条件事务发布。 */
import { z } from 'zod';
import type { StorageRecords } from '@downcity/type/workspace';
import type { NotificationRecord } from './types/Notification.js';
import { notification_target_schema } from './NotificationIdentity.js';

export const item_schema = z.object({
  notification_id: z.string().min(1), block_id: z.string().min(1), agent_id: z.string().min(1).optional(),
  source_kind: z.enum(['session', 'group', 'block']), topic_key: z.string().min(1), event_id: z.string().min(1).optional(),
  title: z.string(), body: z.string().optional(), target: notification_target_schema,
  kind: z.enum(['reply', 'update']), scope: z.enum(['inbox', 'session']), outcome: z.enum(['success', 'failure', 'info']),
  created_at: z.int().nonnegative(), read: z.boolean(),
});
const counter = z.int().nonnegative();
const state_schema = z.strictObject({ format: z.literal(1), revision: counter, clock: counter,
  unread_update_count: counter, unread_failure_count: counter, read_count: counter });
const meta = { table: 'notice_meta', key: 'state' };
const reference = z.object({ notification_id: z.string(), created_at: counter, read: z.boolean() });
export const filters = z.enum(['all', 'pending', 'updates']);
type Changes = Parameters<StorageRecords['atomic']>[0][number][];

/** 固定宽度降序时间，ID 为同时刻记录提供稳定次序。 */
export function order_key(item: NotificationRecord) {
  return `${String(Number.MAX_SAFE_INTEGER - item.created_at).padStart(16, '0')}:${item.notification_id}`;
}

export function category(item: NotificationRecord) {
  return !item.read && item.outcome === 'failure' ? 'pending' : 'updates';
}

/** 按旧值扣减、按新值增加；正文只保存一次。 */
function change_row(changes: Changes, state: z.infer<typeof state_schema>, item: NotificationRecord, delta: 1 | -1) {
  const { notification_id, created_at, read } = item;
  const ref = { notification_id, created_at, read };
  function write(table: string, key: string, value: unknown) {
    changes.push({ table, mutation: delta < 0 ? { type: 'delete', key } : { type: 'set', key, value: JSON.parse(JSON.stringify(value)) } });
  }
  write('notices', notification_id, item);
  state.clock = Math.max(state.clock, created_at);
  if (!read) {
    // Sidebar 不需要会话正文。业务 Block 的公开未读列表仍包含自己的摘要。
    const { body, ...index } = item;
    write('notice_unread', notification_id, item.target.kind === 'block' ? item : index);
  }
  if (item.scope !== 'inbox') return;
  write('inbox_all', order_key(item), ref);
  write(`inbox_${category(item)}`, order_key(item), ref);
  if (read) state.read_count += delta;
  else {
    state.unread_update_count += delta;
    if (item.outcome === 'failure') state.unread_failure_count += delta;
  }
}

/** 一次只加载显式选择的通知；冲突时重新核对旧值，不能扩大一次批量操作的范围。 */
export class NoticeRecords {
  private writes = Promise.resolve();
  constructor(private readonly db: StorageRecords) {}

  async state() { return state_schema.parse(await this.db.get(meta.table, meta.key)); }

  async initialize(load: () => Promise<NotificationRecord[]>, marked: boolean) {
    const existing = await this.db.get(meta.table, meta.key);
    if (existing !== undefined) { state_schema.parse(existing); return; }
    if (marked) throw Error('notification_records_missing');
    const changes: Changes = [];
    const state = state_schema.parse({ format: 1, revision: 1, clock: 0, read_count: 0, unread_update_count: 0, unread_failure_count: 0 });
    const seen = new Set<string>();
    for (const item of await load()) {
      if (seen.has(item.notification_id)) throw Error('notification_duplicate_id');
      seen.add(item.notification_id);
      change_row(changes, state, item, 1);
    }
    changes.push({ table: meta.table, mutation: { type: 'insert', key: meta.key, value: state } });
    if (!await this.db.atomic_if!([{ ...meta, expected: undefined }], changes)) await this.state();
  }

  async get(id: string) {
    const raw = await this.db.get('notices', id);
    return raw === undefined ? undefined : item_schema.parse(raw);
  }

  private async scan(table: string) {
    const result: Awaited<ReturnType<StorageRecords['list']>>[number][] = [];
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.db.list(table, cursor, 500);
      result.push(...rows);
      if (rows.length < 500) return result;
      cursor = rows.at(-1)!.key;
    }
  }

  /** 多次查询只交付同一修订；写入冲突或索引缺失不交付残页。 */
  private async consistent<T>(read: () => Promise<T>) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await this.state();
      const result = await read();
      if ((await this.state()).revision === before.revision) return result;
    }
    throw Error('notification_read_conflict');
  }

  async all() {
    return this.consistent(async () => (await this.scan('notices')).map(row => item_schema.parse(row.value))
      .sort((a, b) => order_key(a).localeCompare(order_key(b))));
  }

  async unread() {
    return this.consistent(async () => (await this.scan('notice_unread')).map(row => item_schema.parse(row.value)));
  }

  async page(filter: z.infer<typeof filters>, after: string | undefined, limit: number) {
    const page = await this.consistent(async () => {
      const rows = await this.db.list(`inbox_${filter}`, after, limit + 1);
      const refs = rows.slice(0, limit).map(row => reference.parse(row.value));
      const items = await Promise.all(refs.map(ref => this.get(ref.notification_id)));
      return { items, refs, next: rows.length > limit ? rows[limit - 1].key : null };
    });
    const items = page.items.map((item, index) => {
      const ref = page.refs[index];
      if (!item || item.notification_id !== ref.notification_id || item.created_at !== ref.created_at || item.read !== ref.read) {
        throw Error('notification_index_invalid');
      }
      return item;
    });
    return { items, next: page.next };
  }

  async bulk(operation: 'read' | 'clear_read', revision: number) {
    if ((await this.state()).revision !== revision) throw Error('notification_page_changed');
    const refs = (await this.scan('inbox_all')).map(row => reference.parse(row.value))
      .filter(ref => ref.read === (operation === 'clear_read'));
    if ((await this.state()).revision !== revision) throw Error('notification_page_changed');
    return refs;
  }

  /** 同一 City 的写入排队，避免事件突发导致有限重试耗尽；跨实例仍由条件事务仲裁。 */
  mutate(ids: readonly string[], change: (items: NotificationRecord[], clock: number) => NotificationRecord[]) {
    const operation = this.writes.then(() => this.commit(ids, change));
    this.writes = operation.then(() => {}, () => {});
    return operation;
  }

  private async commit(ids: readonly string[], change: (items: NotificationRecord[], clock: number) => NotificationRecord[]) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await this.state();
      const previous = (await Promise.all([...new Set(ids)].map(id => this.get(id)))).filter(item => !!item);
      const next = change(previous, before.clock);
      const old = new Map(previous.map(item => [item.notification_id, item]));
      const state = { ...before, revision: before.revision + 1 };
      const changes: Changes = [];
      for (const item of next) {
        const prior = old.get(item.notification_id);
        old.delete(item.notification_id);
        if (prior === item) continue;
        if (prior) change_row(changes, state, prior, -1);
        change_row(changes, state, item_schema.parse(item), 1);
      }
      for (const item of old.values()) change_row(changes, state, item, -1);
      if (!changes.length) {
        if ((await this.state()).revision === before.revision) return false;
        continue;
      }
      changes.push({ table: meta.table, mutation: { type: 'set', key: meta.key, value: state_schema.parse(state) } });
      if (await this.db.atomic_if!([{ ...meta, expected: before }], changes)) return true;
    }
    throw Error('notification_write_conflict');
  }
}
