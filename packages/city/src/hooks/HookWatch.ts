/**
 * 按已发布 Watch 绑定输入、校验事件。日志来源按身份回查，无日志来源只暂存未结算字段。
 * 按实例缓存校验器；替换后不继承旧声明。
 */
import { z } from "zod";
import type { BlockWatch, BlockWatchEvent } from "../block/index.js";
import type { HookRecord, HookRun } from "../types/hooks/HookRuntime.js";
import { is_clock } from "./HookStore.js";

const validators = new WeakMap<BlockWatch, {
  /** 观察参数。 */
  input: z.ZodType;
  /** 事件可见字段。 */
  output: z.ZodType;
}>();
const fields = z.record(z.string(), z.json());

export function bind_watch(rule: HookRecord["rule"], watch?: BlockWatch) {
  if (!watch || is_clock(rule.on)) throw new Error("hook_watch_unavailable");
  const { watch: _name, ...input } = rule.on;
  let checks = validators.get(watch);
  if (!checks) {
    checks = { input: z.fromJSONSchema(watch.input), output: z.fromJSONSchema(watch.output) };
    validators.set(watch, checks);
  }
  if (!checks.input.safeParse(input).success) throw new Error("hook_watch_input_invalid");
  const properties = watch.output.properties;
  if (properties && typeof properties === "object" && Object.keys(rule.filter ?? {}).some(key => !Object.hasOwn(properties, key))) {
    throw new Error("Unknown source field");
  }
  const { output } = checks;
  function validate(event: BlockWatchEvent): void {
    if (typeof event.id !== "string" || !event.id || event.id !== event.id.trim() || event.id.length > 512
      || (event.ref !== undefined && typeof event.ref !== "string") || !Number.isSafeInteger(event.occurred_at)
      || !fields.safeParse(event.fields).success || !output.safeParse(event.fields).success
      || watch?.matches?.(input, event) === false) throw new Error("hook_watch_event_invalid");
  }
  return {
    input, validate,
    restore(run: HookRun): BlockWatchEvent | undefined {
      const observed = run.snapshot ? { id: run.occurrence, fields: run.snapshot, ref: run.event_ref }
        : watch.journal?.read(run.occurrence);
      if (!observed) return;
      const event = { occurred_at: run.occurred_at, ...observed };
      validate(event);
      return event;
    },
  };
}
