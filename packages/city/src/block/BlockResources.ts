/**
 * Block 内按稳定身份复用的资源集合。身份、工厂和实际清理由领域提供。
 * 同键共享初始化；关闭先封闭入口，再等待真实使用结束，绝不把超时等同释放。
 * 回调只借用资源，不能将资源移出回调或在使用中等待它自己的关闭。
 */
import type { BlockResourceEntry } from "./types/BlockResource.js";

/** 每类资源一个集合；不同键的创建、使用和释放互不阻塞。 */
export class BlockResources<T> {
  private readonly entries = new Map<string, BlockResourceEntry<T>>();
  private draining?: Promise<void>;
  private disposed = false;

  constructor(private readonly destroy: (resource: T) => void | Promise<void>) {}

  /** 在回调期间持有使用权；调用取消不影响其他等待者。 */
  async use<R>(key: string, create: () => T | Promise<T>, operation: (resource: T) => R | Promise<R>): Promise<R> {
    if (!key.trim()) throw new Error("block_resource_key_required");
    if (this.disposed || this.draining) throw new Error("block_resources_closing");
    let entry = this.entries.get(key);
    if (!entry) {
      const ready = Promise.resolve().then(create);
      entry = { ready, users: 0, closed: false };
      this.entries.set(key, entry);
      void ready.catch(() => { if (this.entries.get(key) === entry) this.entries.delete(key); });
    }
    if (entry.closed) throw new Error("block_resource_closing");
    entry.users++;
    try {
      const resource = await entry.ready;
      if (entry.closed) throw new Error("block_resource_closing");
      return await operation(resource);
    } finally {
      if (--entry.users === 0) entry.idle?.();
    }
  }

  /** 停止一个身份。释放失败保留同一份对象，禁止创建第二个连接。 */
  release(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve();
    if (entry.closing) return entry.closing;
    entry.closed = true;
    entry.closing = Promise.resolve().then(async () => {
      if (entry.users) await new Promise<void>(resolve => { entry.idle = resolve; });
      // 工厂失败没有已交付对象；工厂自行清理创建中途的私有资源。
      if (this.entries.get(key) !== entry) return;
      await this.destroy(await entry.ready);
      this.entries.delete(key);
    }).finally(() => { entry.closing = undefined; });
    return entry.closing;
  }

  /** 配置切换：结束现有资源后允许按新配置重新获取。 */
  clear(): Promise<void> {
    if (this.draining) return this.draining;
    const pending = [...this.entries.keys()].map(key => this.release(key));
    this.draining = Promise.allSettled(pending).then(results => {
      const errors = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
      if (errors.length) throw new AggregateError(errors, "Block resource cleanup failed");
    }).finally(() => { this.draining = undefined; });
    return this.draining;
  }

  /** 实例退出：永久关闭新使用，允许再次调用以重试未完成的释放。 */
  dispose(): Promise<void> {
    this.disposed = true;
    return this.clear();
  }
}
