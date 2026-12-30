/**
 * 本地来源装配：为具名模块的执行入口绑定在途保护，生命周期只交给 City。
 */
import type { BlockDefinition } from "../../block/index.js";
import type { BlockActions } from "../../block/types/BlockRuntime.js";
import type { BlockContext } from "../../block/types/BlockContext.js";
import type { BlockLifecycleContext } from "../../block/types/BlockHost.js";
import type { StepSnapshot } from "../../block/types/StepSnapshot.js";
import { track_block_source_stream, BlockSourceGate } from "./BlockSourceGate.js";

/** City 独占初始化和释放此适配器，Block 运行层不重复释放原 Block。 */
export class SourceBlock implements BlockDefinition {
  /** Preserve the source Block's Agent deletion owner and write-admission port. */
  get agent_resources(): BlockDefinition["agent_resources"] { return this.source.agent_resources; }
  /** Preserve author localization without introducing another identity. */
  readonly title_locales: BlockDefinition["title_locales"];
  readonly title: string;
  readonly description: string;
  readonly actions: BlockActions;
  readonly session_hooks: BlockDefinition["session_hooks"];
  readonly events: BlockDefinition["events"];
  readonly blocked_session_kinds: BlockDefinition["blocked_session_kinds"];
  readonly resolves: BlockDefinition["resolves"];
  readonly http: BlockDefinition["http"];
  /** 原始 Block 的静态宿主协议集合，宿主目录独立保存已校验的选择快照。 */
  readonly renderers: BlockDefinition["renderers"];

  constructor(readonly name: string, private readonly source: BlockDefinition, private readonly gate: BlockSourceGate) {
    this.blocked_session_kinds = source.blocked_session_kinds;
    this.events = source.events;
    this.renderers = source.renderers;
    this.title = source.title;
    this.title_locales = source.title_locales;
    this.description = source.description;
    const hooks = source.session_hooks;
    const wrap_handlers = <TInput, TOutput>(groups?: Readonly<Record<string, readonly ((input: TInput) => TOutput | Promise<TOutput>)[]>>) => Object.fromEntries(Object.entries(groups ?? {}).map(([point, handlers]) => [point, handlers.map((handler) => Object.assign(async (input: TInput): Promise<TOutput> => {
      const release = gate.acquire(`block:${name}:hook:${point}`);
      try { return await handler(input); } finally { release(); }
    }, { handler_id: (handler as typeof handler & { /** 完成 hook 的持久幂等身份。 */ handler_id?: string }).handler_id }))]));
    this.session_hooks = { pipeline: wrap_handlers(hooks?.pipeline), guard: wrap_handlers(hooks?.guard), effect: wrap_handlers(hooks?.effect) };
    this.resolves = Object.fromEntries(Object.entries(source.resolves ?? {}).map(([point, handler]) => [point, async (input) => {
      const release = gate.acquire(`block:${name}:resolve:${point}`);
      try { return await handler(input); } finally { release(); }
    }]));
    this.http = source.http?.server ? { server: { ...source.http.server, register: (input) => {
      input.app.use("*", async (context, next) => {
        const release = gate.acquire(`block:${name}:http`);
        try { await next(); if (context.res.body) context.res = new Response(track_block_source_stream(context.res.body, release, context.req.raw.signal), context.res); else release(); }
        catch (error) { release(); throw error; }
      });
      source.http!.server!.register(input);
    } } } : undefined;
    this.actions = Object.fromEntries(Object.entries(source.actions ?? {}).map(([id, action]) => [id, {
      ...action,
      ...(action.execute ? { execute: async (...args: Parameters<NonNullable<typeof action.execute>>) => {
        const release = gate.acquire(`block:${name}.${id}`);
        try { return await Reflect.apply(action.execute, action, args); }
        finally { release(); }
      } } : {}),
    }]));
  }

  /** 原始对象接收宿主命名空间上下文。 */
  async initialize(context: BlockLifecycleContext): Promise<void> {
    const wrap = <T>(operation: () => T | Promise<T>, consumer: string) => async () => {
      const release = this.gate.acquire(consumer);
      try { return await operation(); } finally { release(); }
    };
    await this.source.initialize?.({ ...context, get downtown() { return context.downtown; }, block: {
      id: context.block.id,
      background: async (operation) => {
        const release = this.gate.acquire(`block:${this.name}:background`, false);
        try { return await context.block.background(operation); } finally { release(); }
      },
      action: (action) => context.block.action({ ...action, run: (input, host) => wrap(() => action.run(input, host), `block:${this.name}:host:${action.id}`)() }),
      config_action: (action) => context.block.config_action({ ...action, run: (input, config) => wrap(() => action.run(input, config), `block:${this.name}:config:${action.id}`)() }),
    } });
  }
  /** 只有 City 调用，其他清理路径不重复执行。 */
  async dispose(context: BlockLifecycleContext): Promise<void> { await this.source.dispose?.(context); }
  /** 原始实例可基于当前上下文投影系统提示。 */
  async system(context: BlockContext, snapshot: StepSnapshot): Promise<string> { const release = this.gate.acquire(`block:${this.name}:system`); try { return await this.source.system?.(context, snapshot) ?? ""; } finally { release(); } }
  /** 保持原始动态可用性规则。 */
  async availability(context: BlockContext) { const release = this.gate.acquire(`block:${this.name}:availability`); try { return await this.source.availability?.(context) ?? { enabled: true, available: true, reasons: [] }; } finally { release(); } }
}
