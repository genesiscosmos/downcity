/** 常驻 Block 的独立 QuickJS 上下文。串行调用共享同一业务实例，不挂载应用 SDK 或 I/O。 */
import { randomUUID } from "node:crypto";
import { WorkerEngine } from "../../city/block/builtin/runtime/engine/WorkerEngine.js";
import type { BlockJsonValue } from "../index.js";
import type { WorkerModuleManifest } from "../WorkerModule.js";

/** 业务方法和事件端口存于同一个隔离闭包。发布只进入当前调用的候选批次。 */
export function service_program(plan: NonNullable<WorkerModuleManifest["service"]>, declaration: string) {
  return `
    const pending: any[] = [];
    let incoming: ((raw: unknown) => void | Promise<void>) | undefined;
    class Block {
      protected connect(_url: string, _frame: unknown, handler: (raw: unknown) => void | Promise<void>) {
        if (incoming || !${!!plan.socket}) throw Error('block_socket_denied');
        incoming = handler;
      }
    }
    function action(options?: unknown) { return (fn: Function, ctx: ClassMethodDecoratorContext): void => {}; }
    class Event<T> {
      name = '';
      async emit(fields: T, options?: { id: string }) {
        if (pending.length >= 16) throw Error('block_event_limit');
        pending.push(JSON.parse(JSON.stringify({name: this.name, fields, id: options?.id})));
      }
    }
    function event() {
      return (_: undefined, ctx: ClassFieldDecoratorContext) => {
        ctx.addInitializer(function () { (ctx.access.get(this) as Event<unknown>).name = String(ctx.name); });
      };
    }
    ${declaration}
    const service: any = new ${plan.title}();
    const keys = new Map<string, string[]>(${JSON.stringify(plan.methods.map(method => [method.name, method.parameters.map(field => field.name)]))});
    state.dispatch = async (request: any) => {
      pending.length = 0;
      const names = keys.get(request.method);
      const args = names ? names.map(key => request.args[0][key]) : request.args;
      const result = request.method === '@message'
        ? await incoming!(args[0]) : await service[request.method](...args);
      return { result: result === undefined ? null : result, events: pending.splice(0) };
    };
    await service.initialize?.();
    if (${!!plan.socket} && typeof incoming !== 'function') throw Error('block_socket_required');
    if (pending.length) throw Error('block_event_not_ready');
    state.stop = async () => { await service.dispose?.(); };
  `;
}

/** 常驻实例不使用通用 WorkerRuntime 的按次执行名额。超时或取消后整个上下文失效。 */
export class ServiceWorker {
  private readonly engine: WorkerEngine;

  constructor(private readonly lost: () => void) {
    this.engine = new WorkerEngine(() => this.invalidate());
  }

  private invalidate() {
    if (this.release) return;
    void this.terminate();
    if (!this.stopping) this.lost();
  }
  private release?: Promise<void>;
  private tail = Promise.resolve();
  private queued = 0;
  private stopping = false;

  run<T>(method: string, args: BlockJsonValue[], accept: (frame: unknown) => Promise<T>, signal?: AbortSignal, connection?: AbortSignal) {
    if (this.queued >= 16) throw new Error("block_queue_full");
    if (this.stopping || this.release) throw new Error("block_service_stopped");
    const data = JSON.stringify({ method, args });
    if (Buffer.byteLength(data) > 262144) throw new Error("generated_input_too_large");
    this.queued++;
    const task = this.tail.then(async () => {
      if (this.stopping) throw new Error("block_service_stopped");
      // 排队期间原连接可能已被关闭，丢弃尚未进入业务实例的消息。
      connection?.throwIfAborted();
      const result = await this.execute("return await state.dispatch(data);", data, signal);
      signal?.throwIfAborted();
      if (this.stopping) throw new Error("block_service_stopped");
      return accept(result);
    }).finally(() => { this.queued--; });
    this.tail = task.then(() => {}, () => {});
    return task;
  }

  async start(program: string, signal: AbortSignal) {
    try { await this.execute(program, "null", signal); }
    catch (error) { await this.terminate(); throw error; }
  }

  async stop() {
    this.stopping = true;
    if (this.release) return this.release;
    const deadline = setTimeout(() => { void this.terminate(); }, 2000);
    try {
      await this.tail;
      if (!this.release) await this.execute("await state.stop();", "null");
    } finally { clearTimeout(deadline); await this.terminate(); }
  }

  private terminate() { return this.release ??= this.engine.dispose(); }

  private async execute(code: string, program_data: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.release) throw new Error("block_service_stopped");
    const abort = () => this.invalidate();
    const timer = setTimeout(abort, 15000);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const result = await this.engine.execute({ code, program_data, language: "typescript", descriptors: [],
        execution_id: randomUUID(), timeout_ms: 15000, max_output_tokens: 4096,
        declarations: "declare const state: any; declare const data: any;",
      }, async () => { throw new Error("block_port_denied"); });
      if (result.error) throw new Error(result.error);
      if (Buffer.byteLength(JSON.stringify(result.value)) > 65536) throw new Error("generated_result_too_large");
      return result.value;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
}
