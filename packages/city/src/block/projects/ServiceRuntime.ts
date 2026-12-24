/** 重建只替换同版本的隔离上下文，保留事件通道，不重放请求。 */
import { setTimeout as delay } from "node:timers/promises";
import { ServiceWorker } from "./ServiceWorker.js";

export class ServiceRuntime {
  private readonly lifetime = new AbortController();
  private readonly failures: number[] = [];
  private current?: ServiceWorker;
  private source?: (signal: AbortSignal) => Promise<void>;
  private connection?: AbortController;
  private listening?: Promise<void>;

  /** 只有工程目录提交批准版本后才能启动；重建 Worker 时沿用同一份获批声明。 */
  activate(source: (signal: AbortSignal) => Promise<void>) {
    this.source = source;
    this.listen();
  }

  private listen() {
    if (!this.source || !this.worker || this.connection) return;
    this.connection = new AbortController();
    this.listening = this.source(this.connection.signal);
  }

  private async disconnect() {
    this.connection?.abort();
    await this.listening;
    this.connection = undefined;
  }
  private recovery?: Promise<void>;
  private status: "starting" | "running" | "recovering" | "failed" | "stopped" = "starting";

  constructor(private readonly program: string, private readonly restart: boolean) {}

  get state() { return this.status; }
  get worker() { return this.status === "running" ? this.current : undefined; }

  async start(signal: AbortSignal) {
    const combined = AbortSignal.any([signal, this.lifetime.signal]);
    combined.throwIfAborted();
    const worker: ServiceWorker = new ServiceWorker(() => this.lost(worker));
    this.current = worker;
    try {
      await worker.start(this.program, combined);
      combined.throwIfAborted();
      this.status = "running";
      this.listen();
    } catch (error) {
      await worker.stop().catch(() => undefined);
      throw error;
    }
  }

  private lost(worker: ServiceWorker) {
    if (worker !== this.worker) return;
    this.status = "recovering";
    this.recovery = this.recover(worker).catch(() => {
      if (!this.lifetime.signal.aborted) this.status = "failed";
    });
  }

  private async recover(previous: ServiceWorker) {
    await this.disconnect();
    await previous.stop();
    const { signal } = this.lifetime;
    while (this.restart && !signal.aborted) {
      const now = Date.now();
      while (this.failures.length && now - this.failures[0]! >= 60000) this.failures.shift();
      if (this.failures.length >= 3) break;
      await delay(250 * 2 ** this.failures.length, undefined, { signal });
      this.failures.push(Date.now());
      try { await this.start(signal); return; } catch { /* 初始化失败也消耗本轮额度。 */ }
    }
    if (!signal.aborted) this.status = "failed";
  }

  async stop() {
    this.status = "stopped";
    this.lifetime.abort();
    await this.disconnect();
    await this.recovery;
    // 即使业务 dispose 抛错，ServiceWorker 也已在 finally 中终止执行环境。
    await this.current?.stop().catch(() => undefined);
    this.current = undefined;
  }
}
