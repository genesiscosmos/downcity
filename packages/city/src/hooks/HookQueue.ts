/**
 * 每个 Agent 一份有界队列。规则内部按接收顺序执行，不同规则轮换领取空位。
 * 退避中的规则不占执行位。队列只记录内存调度信息，重启由 HookStore 重建。
 */
import type { HookRecord, HookRun } from "../types/hooks/HookRuntime.js";

const parallel_rules = 4;

export class HookQueue {
  private readonly pending = new Map<string, Map<string, HookRun>>();
  private readonly running = new Map<string, Promise<void>>();
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(private readonly resolve: (id: string) => HookRecord | undefined,
    private readonly execute: (item: HookRecord, run: HookRun) => Promise<void>) {}

  push(id: string, run: HookRun): void {
    if (this.closed) return;
    const lane = this.pending.get(id) ?? new Map<string, HookRun>();
    lane.set(run.request_id, run);
    this.pending.set(id, lane);
    this.drain();
  }

  cancel(id: string): void {
    this.pending.delete(id);
    this.drain();
  }

  private drain(): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    let wake = Infinity;
    for (const [id, lane] of this.pending) {
      if (this.running.size >= parallel_rules) break;
      if (this.running.has(id)) continue;
      const item = this.resolve(id);
      if (!item || item.rule.paused) { this.pending.delete(id); continue; }
      if (item.resume_at && item.resume_at > Date.now()) {
        wake = Math.min(wake, item.resume_at);
        continue;
      }
      const request = lane.keys().next().value!;
      lane.delete(request);
      this.pending.delete(id);
      if (lane.size) this.pending.set(id, lane);
      const run = item.runs.find(entry => entry.request_id === request && entry.version === item.version);
      if (!run || (run.status !== "pending" && run.status !== "running")) continue;
      const task = Promise.resolve().then(() => this.execute(item, run)).finally(() => {
        this.running.delete(id);
        this.drain();
      });
      this.running.set(id, task);
    }
    if (Number.isFinite(wake)) {
      this.timer = setTimeout(() => this.drain(), Math.max(1, wake - Date.now()));
      this.timer.unref();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    this.pending.clear();
    await Promise.all(this.running.values());
  }
}
