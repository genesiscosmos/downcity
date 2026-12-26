/** 实例拥有发布能力；对外只公开 BlockWatch，不暴露发布端口。 */
import { z } from "zod";
import { create_event } from "../BlockEvent.js";
import type { BlockDefinition, BlockJsonObject } from "../index.js";
import type { BlockLifecycleContext } from "../types/BlockHost.js";
import type { BlockWatch } from "../types/BlockWatch.js";
import type { EventSignature } from "./ServiceSignature.js";
import { fields_schema } from "./Signature.js";

const marked = new WeakMap<object, string>();
const publishers = new WeakMap<object, (fields: unknown, id?: string) => Promise<void>>();

/** 即时发布；每次调用只向当时已获准的订阅者分发。 */
export class Event<T> {
  async emit(fields: T, options?: { /** 可选的稳定来源标识，省略时使用本次发布的 UUID。 */ id: string }): Promise<void> {
    const send = publishers.get(this);
    if (!send) throw new Error("block_event_unavailable");
    await send(fields, options?.id);
  }
}

/** 可信 Package 只登记来源的订阅接口，不把连接或发布方法放进目录。 */
interface PackageSource {
  /** 含输入输出契约、过滤和启动逻辑的公开观察端口。 */
  readonly event: BlockWatch;
}

const package_events = new WeakMap<object, Record<string, BlockWatch>>();

/** 由基类在派生字段初始化前建立独立目录；无事件时不暴露空目录。 */
export function bind_package_events(instance: BlockDefinition) {
  package_events.set(instance, Object.create(null));
}

/** 简写类标记编译器声明的发布字段；普通 Package 按字段名注册自有事件源。 */
export function event() {
  return <T extends object, V extends PackageSource | Event<object>>(
    _: undefined, context: ClassFieldDecoratorContext<T, V>,
  ) => {
    if (context.static || context.private || typeof context.name !== "string") throw new Error("block_event_field_required");
    const name = context.name;
    context.addInitializer(function () {
      const value = context.access.get(this);
      const events = package_events.get(this);
      if (!events) {
        if (!(value instanceof Event)) throw new Error("block_event_field_required");
        marked.set(value, name);
        return;
      }
      const source = value instanceof Event ? undefined : value?.event;
      if (typeof source?.start !== "function") throw new Error(`block_event_source_required: ${name} needs create_event(...) or a source with .event; Event<T> requires compile_block or build_block`);
      if (Object.hasOwn(events, name) || (Object.hasOwn(this, "events") && Reflect.get(this, "events") !== events))
        throw new Error(`block_event_conflict: ${name}`);
      if (!Object.hasOwn(this, "events")) Object.defineProperty(this, "events", { value: events, enumerable: true });
      events[name] = source;
    });
  };
}

/** 每次实例化都创建独立发布器。隔离工程的订阅必须精确绑定该版本。 */
export function event_channels(signatures: readonly EventSignature[], version?: string) {
  const events: Record<string, BlockWatch> = Object.create(null);
  const input = version ? z.strictObject({ version: z.literal(version) }) : z.strictObject({});
  const channels = new Map(signatures.map(signature => {
    const output = fields_schema(signature.fields);
    const channel = create_event({ description: signature.description,
      input: z.toJSONSchema(input) as BlockJsonObject, output: z.toJSONSchema(output) as BlockJsonObject });
    events[signature.name] = channel.event;
    return [signature.name, { output, publish: channel.publish }] as const;
  }));
  let active = false;
  function prepare(name: string, value: unknown, id?: string) {
    const channel = channels.get(name);
    if (!channel || !active) throw new Error("block_event_unavailable");
    const fields = channel.output.parse(value) as BlockJsonObject;
    const key = id === undefined ? globalThis.crypto.randomUUID() : z.string().min(1).max(256).parse(id);
    return async () => {
      if (!active) throw new Error("block_event_unavailable");
      await channel.publish({ id: key, fields });
    };
  }
  return { events, prepare, start() { active = true; }, stop() { active = false; } };
}

/** 在派生字段初始化完成后绑定事件，停用时先撤销发布，再交给业务清理。 */
export function bind_service(instance: BlockDefinition, signatures: readonly EventSignature[], activate: (signal: AbortSignal) => void, version?: string, release?: () => Promise<void>) {
  const lifetime = new AbortController();
  const channels = event_channels(signatures, version);
  const initialize = instance.initialize;
  const dispose = instance.dispose;
  let started = false;
  Object.defineProperties(instance, {
    events: { value: channels.events, enumerable: true },
    initialize: { value: async (context: BlockLifecycleContext) => {
      if (started) throw new Error("block_instance_reused");
      started = true;
      for (const { name } of signatures) {
        const field = Object.getOwnPropertyDescriptor(instance, name)?.value;
        if (marked.get(field) !== name) throw new Error(`block_event_unavailable: ${name}`);
        publishers.set(field, (fields, id) => channels.prepare(name, fields, id)());
      }
      if (initialize) await Reflect.apply(initialize, instance, []);
      context.abort_signal.throwIfAborted();
      channels.start();
      try { activate(lifetime.signal); }
      catch (error) { channels.stop(); lifetime.abort(); throw error; }
    } },
    dispose: { value: async () => {
      channels.stop();
      lifetime.abort();
      try { if (dispose) await Reflect.apply(dispose, instance, []); }
      finally { await release?.(); }
    } },
  });
}
