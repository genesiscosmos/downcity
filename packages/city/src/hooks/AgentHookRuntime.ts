/**
 * City 为每个已绑定 Agent 维护一份可重建索引。接收与变更串行落盘；执行只经过 Work Session，
 * 不在存储事务里等待模型、Power 或审批。每个主体一次处理一个发生项，主体之间互不阻塞。
 */
import { randomUUID } from "node:crypto";
import type { Agent, AgentHooks, AgentHookView, SessionProgramExecutor } from "@downcity/agent";
import type { StorageProvider } from "@downcity/type";
import type { CityProgramContext } from "../city/types/City.js";
import type { ClockEvent } from "../types/clock/Clock.js";
import type { HookDelivery, HookHost, HookRecord, HookRun } from "../types/hooks/HookRuntime.js";
import { CityClock, clock_event } from "../clock/Clock.js";
import { HookStore, hook_rule } from "./HookStore.js";

/** 未结算记录必须保留；仅裁剪已可由 Session 历史独立回查的旧索引。 */
function recent(runs: HookRun[]): HookRun[] {
  let settled = 0;
  return runs.filter(entry => unfinished(entry) || ++settled <= 32);
}

const unfinished = (run: HookRun) => run.status === "pending" || run.status === "running";
const program_id = (item: HookRecord) => `city:hook:${item.rule.id}`;

/** 一次性时刻错过后不自动补做。已接收但尚未结算的记录单独恢复。 */
function clock_state(item: HookRecord): AgentHookView["state"] {
  if (item.rule.paused) return "paused";
  const on = item.rule.on;
  if (on.watch === "clock.at") {
    if (item.runs.some(run => run.occurrence === on.at)) return "finished";
    if (Date.parse(on.at) <= Date.now()) return "missed";
  }
  return "watching";
}

export class AgentHookRuntime {
  private readonly store: HookStore;
  private readonly items = new Map<string, HookRecord>();
  private readonly stops = new Map<string, () => void>();
  private readonly unavailable = new Set<string>();
  private chain: Promise<void>;
  private queue = Promise.resolve();
  private active?: HookDelivery;
  private closed = false;
  private broken = false;
  readonly api: AgentHooks;

  constructor(private readonly agent: Agent, storage: StorageProvider, private readonly clock: CityClock,
    private readonly host: HookHost) {
    this.store = new HookStore(storage, agent.id);
    this.api = Object.freeze<AgentHooks>({
      list: () => this.serial(async () => [...this.items.values()].map(item => this.view(item))),
      save: async (input, expected) => {
        const rule = hook_rule.parse(input);
        return await this.serial(async () => {
          const previous = this.items.get(rule.id);
          if (previous?.version !== expected) throw new Error("hook_version_conflict");
          if (!rule.paused) {
            this.check(rule);
            if (rule.on.watch === "clock.at" && Date.parse(rule.on.at) <= Date.now()) throw new Error("hook_time_passed");
          }
          const runs = (previous?.runs ?? []).map(run => unfinished(run) ? { ...run, status: "cancelled" as const } : run);
          const item = { rule, version: randomUUID(), runs: recent(runs) };
          await this.replace(rule.id, item);
          this.detach(rule.id);
          this.attach(item);
          return this.view(item);
        });
      },
      remove: (id, expected) => this.serial(async () => {
        const previous = this.items.get(id);
        if (!previous || previous.version !== expected) throw new Error("hook_version_conflict");
        await this.replace(id);
        this.detach(id);
      }),
    });
    this.chain = this.restore().catch(() => { this.broken = true; });
  }

  private async restore(): Promise<void> {
    const [records] = await Promise.all([this.store.load(), this.host.ready]);
    if (this.closed) return;
    for (const item of records) {
      this.items.set(item.rule.id, item);
      this.attach(item);
    }
    for (const item of records) {
      for (const run of [...item.runs].reverse()) {
        if (unfinished(run) && run.version === item.version && !item.rule.paused) this.enqueue(item, run);
      }
    }
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.chain.then(() => {
      if (this.closed) throw new Error("agent_hooks_detached");
      if (this.broken) throw new Error("hook_store_unavailable");
      return operation();
    });
    this.chain = task.then(() => undefined, () => undefined);
    return task;
  }

  private async replace(id: string, next?: HookRecord): Promise<void> {
    const records = new Map(this.items);
    if (next) records.set(id, next);
    else records.delete(id);
    await this.store.commit([...records.values()]);
    if (next) this.items.set(id, next);
    else this.items.delete(id);
  }

  private check(rule: HookRecord["rule"]): void {
    this.host.check(rule.workspace_id);
    if (typeof rule.action !== "string" && !this.host.execute) throw new Error("hook_executor_unavailable");
  }

  private view(item: HookRecord): AgentHookView {
    let state = clock_state(item);
    if (this.unavailable.has(item.rule.id)) state = "unavailable";
    else if (state === "watching") {
      try { this.check(item.rule); } catch { state = "unavailable"; }
    }
    return structuredClone({ ...item.rule, version: item.version, runs: item.runs, state });
  }

  private detach(id: string): void {
    this.stops.get(id)?.();
    this.stops.delete(id);
    this.unavailable.delete(id);
    if (this.active?.record.rule.id === id) this.active.controller.abort();
  }

  private attach(item: HookRecord): void {
    if (this.closed || clock_state(item) !== "watching") return;
    const { id, on } = item.rule;
    try {
      this.stops.set(id, this.clock.observe(on, async event => {
        try { await this.serial(() => this.accept(item, event)); }
        catch (error) {
          if (this.current(item)) this.unavailable.add(id);
          throw error;
        }
      }));
    } catch { this.unavailable.add(id); }
  }

  private current(item: HookRecord): boolean {
    return !this.closed && !item.rule.paused && this.items.get(item.rule.id)?.version === item.version;
  }

  /** 只有先写入发生项，才允许创建 Session；重复回调、夏令时回拨和重启共享同一身份。 */
  private async accept(item: HookRecord, event: ClockEvent): Promise<void> {
    if (!this.current(item)) return;
    const { rule, version } = item;
    const current = this.items.get(rule.id)!;
    if (current.runs.some(run => run.occurrence === event.id)) return;
    const run: HookRun = { occurrence: event.id, occurred_at: event.occurred_at,
      version, request_id: `hook:${randomUUID()}`, status: "pending" };
    try {
      this.check(rule);
      if (!Object.entries(rule.filter ?? {}).every(([key, value]) => event.fields[key] === value)) run.status = "filtered";
    } catch {
      run.status = "failed";
      run.error = "hook_access_unavailable";
    }
    const runs = recent([run, ...current.runs]);
    await this.replace(rule.id, { ...current, runs });
    this.unavailable.delete(rule.id);
    if (rule.on.watch === "clock.at") {
      this.stops.get(rule.id)?.();
      this.stops.delete(rule.id);
    }
    if (unfinished(run)) this.enqueue(item, run);
  }

  /** 变更和接收共享写入顺序，已撤销的版本不能覆盖新定义或再次领取。 */
  private update(item: HookRecord, run: HookRun, patch: Partial<HookRun>): Promise<void> {
    return this.serial(async () => {
      if (!this.current(item)) throw new Error("hook_revoked");
      const current = this.items.get(item.rule.id)!;
      const entry = current.runs.find(value => value.request_id === run.request_id);
      if (!entry || !unfinished(entry)) throw new Error("hook_run_closed");
      if (patch.status === "running" && entry.status !== "pending") throw new Error("hook_result_unknown");
      const runs = current.runs.map(value => value === entry ? { ...entry, ...patch } : value);
      await this.replace(item.rule.id, { ...current, runs: recent(runs) });
    });
  }

  private enqueue(item: HookRecord, run: HookRun): void {
    this.queue = this.queue.then(async () => {
      if (!this.current(item)) return;
      try { await this.deliver(item, run); }
      catch {
        if (this.current(item)) this.unavailable.add(item.rule.id);
      }
    });
  }

  /** 重启沿用创建键与请求 ID。Session 先查写前结果；已领取却无结果时禁止重新进入动作。 */
  private async deliver(item: HookRecord, run: HookRun): Promise<void> {
    let session_id: string | undefined;
    let stage = "hook_workspace_unavailable";
    try {
      const workspace = await this.host.enter(item.rule.workspace_id);
      if (!this.current(item)) return;
      stage = "hook_session_unavailable";
      const session = await this.agent.sessions.ensure_session({ creation_key: run.request_id, workspace });
      session_id = session.id;
      if (!this.current(item)) return;
      if (run.session_id && run.session_id !== session.id) throw new Error("hook_session_changed");
      const controller = new AbortController();
      this.active = { record: item, run, controller, session_id };
      const event = clock_event(item.rule.on, run.occurred_at);
      if (event.id !== run.occurrence) throw new Error("hook_occurrence_changed");
      stage = "hook_submission_failed";
      const handle = await session.execute({ request_id: run.request_id,
        program_ref: { id: program_id(item), version: item.version },
        data: { id: event.id, occurred_at: event.occurred_at, fields: event.fields }, abort_signal: controller.signal });
      stage = "hook_result_unknown";
      // 输入的取消信号约束受理；已经受理的 Turn 必须按句柄停止，避免误停后续工作。
      const stop = () => { void session.stop(handle.id).catch(() => undefined); };
      controller.signal.addEventListener("abort", stop, { once: true });
      if (controller.signal.aborted) stop();
      const result = await handle.finished.finally(() => controller.signal.removeEventListener("abort", stop));
      if (!this.current(item)) return;
      stage = "hook_settlement_failed";
      await this.update(item, run, { session_id, turn_id: handle.id, status: result.success ? "done" : "failed",
        ...(!result.success ? { error: run.status === "running" ? "hook_result_unconfirmed" : "hook_turn_failed" } : {}) });
    } catch (error) {
      if (!this.current(item)) return;
      if (stage === "hook_settlement_failed") throw error;
      await this.update(item, run, { status: "failed", error: stage, ...(session_id ? { session_id } : {}) });
    } finally {
      this.active = undefined;
      if (session_id) this.agent.sessions.release(session_id);
    }
  }

  /** 只由 Session 在程序阶段回调。写入领取标记后才允许进入宿主程序或转交模型。 */
  async execute(input: Parameters<SessionProgramExecutor>[0], context: CityProgramContext) {
    const active = this.active;
    if (!active || active.session_id !== context.session_id || active.run.request_id !== input.request_id
      || active.record.version !== input.program_ref.version || program_id(active.record) !== input.program_ref.id
      || active.record.rule.workspace_id !== context.workspace_id) throw new Error("hook_caller_invalid");
    const { record, run, controller } = active;
    const { rule } = record;
    const check = () => {
      if (!this.current(record)) throw new Error("hook_revoked");
      context.abort_signal.throwIfAborted();
      controller.signal.throwIfAborted();
      this.check(rule);
    };
    check();
    await this.update(record, run, { status: "running", session_id: context.session_id, turn_id: context.turn_id });
    check();
    if (typeof rule.action === "string") {
      const instruction = rule.attention ? `Only act if this condition holds: ${rule.attention}\n${rule.action}` : rule.action;
      return { kind: "ask" as const, instruction, data: input.data };
    }
    const result = await this.host.execute!({ ...input, program_ref: { ...rule.action } }, Object.freeze({
      ...context, abort_signal: AbortSignal.any([context.abort_signal, controller.signal]),
      run_action: (...args: Parameters<CityProgramContext["run_action"]>) => {
        check();
        return context.run_action(...args);
      },
    }));
    check();
    return result;
  }

  /** 同步撤销入口，等待已经开始的存储与执行操作，保证 City 可以随后释放 Session 和存储。 */
  async close(): Promise<void> {
    this.closed = true;
    this.active?.controller.abort();
    for (const stop of this.stops.values()) stop();
    this.stops.clear();
    await this.chain;
    await this.queue;
  }
}
