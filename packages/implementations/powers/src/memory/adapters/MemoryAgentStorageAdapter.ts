/** Agent 私有文件 Adapter 的生命期边界：所有读、初始化与锁都会受理占用，旧缓存不能借同名新目录复活。 */
import type { MemoryStorageAdapter } from "../types/MemoryStorage.js";
import type { MemoryAgentLifecycle } from "../storage/MemoryAgentLifecycle.js";

/** 只持有一个 Agent 的固定目录身份，底层实现仍负责文件原子性与路径校验。 */
export class MemoryAgentStorageAdapter implements MemoryStorageAdapter {
  readonly name = "agent-file";
  constructor(private readonly storage: MemoryStorageAdapter, private readonly lifecycle: MemoryAgentLifecycle,
    private readonly agent_id: string) {}

  /** 统一覆盖初始化、文件读写及跨 await 的范围锁。 */
  private async run<T>(run: () => Promise<T>): Promise<T> {
    return await this.lifecycle.run([this.agent_id], this, run);
  }
  async initialize(): Promise<void> { await this.run(() => this.storage.initialize()); }
  async has(key: string): Promise<boolean> { return await this.run(() => this.storage.has(key)); }
  async has_entries(prefix: string): Promise<boolean> { return await this.run(() => this.storage.has_entries(prefix)); }
  async read(key: string): Promise<string | null> { return await this.run(() => this.storage.read(key)); }
  async write(key: string, content: string): Promise<void> { await this.run(() => this.storage.write(key, content)); }
  async list(prefix: string) { return await this.run(() => this.storage.list(prefix)); }
  async delete(key: string): Promise<void> { await this.run(() => this.storage.delete(key)); }
  async with_scope_lock<T>(scope_key: string, operation: () => Promise<T>): Promise<T> {
    return await this.run(() => this.storage.with_scope_lock(scope_key, operation));
  }
  /** 释放底层句柄不创建数据，因此不再要求 Agent 存活。 */
  async dispose(): Promise<void> { await this.storage.dispose(); }
}
