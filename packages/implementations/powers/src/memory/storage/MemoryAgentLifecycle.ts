/** Memory 自有的 Agent 准入：同步关入口、投影在途占用，并以目录身份隔离同名 Agent 的不同生命期。 */
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat } from "node:fs/promises";
import path from "node:path";
import type { AgentResourceFinding } from "@downcity/city";
import type { MemoryAgentSnapshot, MemoryAgentAdmission, MemoryJobContinuation } from "../types/MemoryAgentLifecycle.js";
import type { MemoryKnowledgeAccess } from "../types/MemoryAccess.js";
import type { MemoryJobInput } from "../types/MemoryJob.js";

/** Job 的来源、执行和访问身份都属于删除保护对象。 */
export function memory_job_agent_ids(job: MemoryJobInput): string[] {
  return [...new Set([job.access.agent_id, job.execution_agent_id, ...job.sources.map(source => source.agent_id)].filter((id): id is string => Boolean(id)))];
}

/** 仅跟随一个 MemoryPower 实例，不参与宿主锁或等待模型。 */
export class MemoryAgentLifecycle {
  private readonly blocked = new Map<string, number>();
  private readonly active = new Map<string, number>();
  private readonly snapshots = new WeakMap<object, Record<string, string>>();
  private readonly context = new AsyncLocalStorage<Map<string, MemoryAgentAdmission>>();

  constructor(private readonly platform_root_path: string) {}

  /** 在调用栈内立即关闭新受理；已有工作继续，inspect 用 busy 明确拒绝删除。 */
  async guard(agent_id: string): Promise<() => void> {
    this.blocked.set(agent_id, (this.blocked.get(agent_id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.blocked.get(agent_id) ?? 1) - 1;
      if (remaining) this.blocked.set(agent_id, remaining);
      else this.blocked.delete(agent_id);
    };
  }

  /** Session 工具可能在独立队列 stage；仅恢复当前 Job 的受理上下文，不延长其有效期。 */
  bind_job_continuation(): MemoryJobContinuation {
    const context = this.context.getStore() ?? new Map<string, MemoryAgentAdmission>();
    return async (operation) => await this.context.run(context, operation);
  }

  /** 消费者在 guard 释放后恢复尚未开始的持久化请求。 */
  is_guarded(agent_id: string): boolean { return this.blocked.has(agent_id); }

  /** 只返回占用数，不泄漏内容，也不等待长计算。 */
  inspect(agent_id: string): AgentResourceFinding[] {
    const count = this.active.get(agent_id) ?? 0;
    return count ? [{ owner: "memory", status: "blocked", kind: "memory_busy", details: { agent_id, active_operations: count } }] : [];
  }

  /** 管理入口按真实目标范围保护；普通入口也保护执行 Agent，即使写 User/Workspace。 */
  async with_access<T>(access: MemoryKnowledgeAccess, run: () => Promise<T>): Promise<T> {
    const agent_id = access.agent_id ?? (access.managed_scope?.type === "agent" ? access.managed_scope.id : undefined);
    return await this.run(agent_id ? [agent_id] : [], access, run);
  }

  /** 目录身份既用于缓存失效，也可随 Job/订阅/后台范围持久化。缺失目录绝不创建。 */
  async generation(agent_id: string): Promise<string> {
    if (!/^[a-z0-9_]+$/u.test(agent_id)) throw new Error("Invalid Memory Agent identity");
    const stats = await lstat(path.join(this.platform_root_path, "agents", agent_id), { bigint: true });
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("Memory Agent root must be a real directory");
    return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`;
  }

  /** 入站时先登记占用，覆盖身份检查、锁等待、短写以及模型/宿主投递的整个 await。 */
  async run<T>(agent_ids: string[], snapshot: object, run: () => Promise<T>, persisted?: MemoryAgentSnapshot): Promise<T> {
    const ids = [...new Set(agent_ids)];
    const parent = this.context.getStore();
    const admitted = new Map(parent);
    const owned: MemoryAgentAdmission[] = [];
    try {
      // 此段没有 await，guard 与准入在同一 JS 调用栈内线性化。
      for (const agent_id of ids) {
        const inherited = parent?.get(agent_id);
        if (this.blocked.has(agent_id) && !inherited?.active) throw Object.assign(new Error(`Memory Agent is guarded: ${agent_id}`), { code: "memory_agent_guarded", agent_id });
        // 每个异步操作独立计数；父操作先返回也不能丢失已受理子操作的占用。
        const admission: MemoryAgentAdmission = { agent_id, active: true, generation: inherited?.active ? inherited.generation : undefined };
        admitted.set(agent_id, admission);
        owned.push(admission);
        this.active.set(agent_id, (this.active.get(agent_id) ?? 0) + 1);
      }
      const pinned = this.snapshots.get(snapshot) ?? {};
      this.snapshots.set(snapshot, pinned);
      for (const agent_id of ids) {
        const generation = await this.generation(agent_id);
        const expected = persisted?.agent_generations?.[agent_id] ?? pinned[agent_id] ?? admitted.get(agent_id)?.generation;
        if (expected && expected !== generation) throw new Error(`Stale Memory Agent lifetime: ${agent_id}`);
        pinned[agent_id] = generation;
        admitted.get(agent_id)!.generation = generation;
      }
      if (persisted) persisted.agent_generations = { ...persisted.agent_generations, ...pinned };
      return await this.context.run(admitted, run);
    } finally {
      for (const admission of owned) {
        admission.active = false;
        const remaining = (this.active.get(admission.agent_id) ?? 1) - 1;
        if (remaining) this.active.set(admission.agent_id, remaining);
        else this.active.delete(admission.agent_id);
      }
    }
  }
}
