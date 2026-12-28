/** 独立 Block 的确认和私密输入。只有持有来源生命周期的宿主能创建等待者；决定先落盘再交付。 */
import { isDeepStrictEqual } from 'node:util';
import type { BlockLifecycleContext } from '@/block/index.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { StorageRecords } from '@downcity/type/workspace';

type RequestStore = Pick<StorageRecords, 'get' | 'list' | 'compare_exchange'>;

/** 文件型 Provider 使用相同的条件写语义，锁与快照都位于 Block 私有目录。 */
function file_store({ files, path }: BlockLifecycleContext['storage']): RequestStore {
  const filename = (id: string) => `${z.uuid().parse(id)}.json`;
  async function get(_table: string, id: string) {
    const file = filename(id);
    return await files.path_exists(file) ? record.parse(JSON.parse(new TextDecoder().decode(await files.read_file(file)))) : undefined;
  }
  return {
    get,
    async list(table, after = '', limit = 100) {
      const keys = (await files.read_directory(path)).filter(entry => entry.is_file && entry.name.endsWith('.json'))
        .map(entry => entry.name.slice(0,-5)).filter(key => key > after && z.uuid().safeParse(key).success).sort().slice(0, limit);
      return Promise.all(keys.map(async key => ({ key, value: (await get(table, key))! })));
    },
    async compare_exchange(table, key, expected, next) {
      return files.with_file_lock('interaction.lock', async () => {
        if (!isDeepStrictEqual(await get(table, key), expected)) return false;
        await files.write_file_atomically(filename(key), JSON.stringify(record.parse(next)));
        return true;
      });
    },
  };
}

const table = 'requests';
const record = z.object({
  interaction_id: z.string(), block_id: z.string(), title: z.string().trim().min(1).max(1024),
  created_at: z.number(), status: z.enum(['pending', 'resolved', 'denied', 'cancelled']),
  resolved_at: z.number().optional(),
  question: z.string().trim().min(1).max(1024).optional(),
});
export type BlockRequest = z.infer<typeof record>;

/** 每次注册都使用新的 ID，重启后不能把旧审批交给新调用。 */
export class BlockRequests {
  private records?: RequestStore;
  // 写入目的地永远由发起请求的实例闭合，不持久化回调或用户答案。
  private readonly writers = new Map<string, (value: string) => Promise<void>>();
  private readonly committing = new Set<string>();
  private readonly waiters = new Map<string, (approved: boolean) => void>();
  constructor(private readonly changed: (entry: BlockRequest) => void) {}

  async initialize(storage: BlockLifecycleContext['storage']) {
    if (!storage.records) await storage.files.ensure_directory(storage.path);
    this.records = storage.records ?? file_store(storage);
    // 无持久执行检查点的原生回调不能重放。只关闭上次运行遗留的请求。
    for (const entry of await this.list()) {
      if (entry.status === 'pending') await this.finish(entry.interaction_id, 'cancelled');
    }
  }

  async get(id: string) {
    if (!z.uuid().safeParse(id).success) return undefined;
    const raw = await this.records?.get(table, id);
    return raw === undefined ? undefined : record.parse(raw);
  }

  /** 常规刷新只读取当前有等待者的请求；历史扫描仅用于初始化与显式历史查询。 */
  async pending(): Promise<BlockRequest[]> {
    const items = await Promise.all([...this.waiters.keys()].map(id => this.get(id)));
    return items.filter((item): item is BlockRequest => item?.status === 'pending');
  }

  async list(): Promise<BlockRequest[]> {
    if (!this.records) return [];
    const items: BlockRequest[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.records.list(table, after, 100);
      if (!page.length) return items;
      for (const row of page) items.push(record.parse(row.value));
      after = page[page.length - 1]!.key;
    }
  }

  async request(block_id: string, title: string, signal: AbortSignal, secret?: {
    /** 公开问题，不包含答案。 */ question: string;
    /** 绑定原安装和业务键的写入回调。 */ save: (value: string) => Promise<void>;
  }): Promise<boolean> {
    const records = this.records;
    if (!records) throw new Error('interaction_storage_unavailable');
    signal.throwIfAborted();
    const id = randomUUID();
    const entry = record.parse({ interaction_id: id, block_id, title, ...(secret ? {question: secret.question} : {}), status: 'pending', created_at: Date.now() });
    let deliver!: (approved: boolean) => void;
    const result = new Promise<boolean>(resolve => { deliver = resolve; });
    this.waiters.set(id, deliver);
    if (secret) this.writers.set(id, secret.save);
    const abort = () => { void this.finish(id, 'cancelled').catch(() => deliver(false)); };
    try {
      if (!await records.compare_exchange(table, id, undefined, entry)) throw new Error('interaction_conflict');
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted || records !== this.records) abort();
      else this.changed(entry);
      return (await result) && !signal.aborted && records === this.records;
    } finally {
      signal.removeEventListener('abort', abort);
      this.waiters.delete(id);
      this.writers.delete(id);
    }
  }

  async finish(id: string, status: Exclude<BlockRequest['status'], 'pending'>) {
    return this.commit(id, status);
  }

  async submit_private(id: string, value: string) {
    if (typeof value !== 'string' || !value || Buffer.byteLength(value) > 65536) throw new Error('interaction_private_invalid');
    return this.commit(id, 'resolved', value);
  }

  /** 在第一次 await 之前抢占请求，阻止重复提交及普通确认抢先完成私密请求。 */
  private async commit(id: string, status: Exclude<BlockRequest['status'], 'pending'>, value?: string) {
    const records = this.records;
    if (!records || this.committing.has(id)) throw new Error('interaction_unavailable');
    this.committing.add(id);
    try {
      const raw = await records.get(table, id);
      const before = record.parse(raw);
      if (before.status !== 'pending' || (status !== 'cancelled' && !this.waiters.has(id))) throw new Error('interaction_unavailable');
      if (value !== undefined) {
        const save = this.writers.get(id);
        if (!before.question || !save) throw new Error('interaction_private_unavailable');
        try { await save(value); } catch { throw new Error('interaction_private_save_failed'); }
      } else if (before.question && status === 'resolved') throw new Error('interaction_private_required');
      const next = { ...before, status, resolved_at: Date.now() };
      if (!await records.compare_exchange(table, id, raw, next)) throw new Error('interaction_conflict');
      this.waiters.get(id)?.(status === 'resolved');
      this.changed(next);
    } finally { this.committing.delete(id); }
  }

  async dispose() {
    for (const [id, deliver] of this.waiters) {
      try { await this.finish(id, 'cancelled'); } catch { deliver(false); }
    }
    this.records = undefined;
  }
}
