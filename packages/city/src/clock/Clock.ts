/**
 * City 内建时间来源。相同的日历选择或绝对时刻共用一次观察，最后一条规则离开即停。
 * 时间源只负责产生事实，不解释规则、不保存 Agent 或工作区调用上下文。
 */
import { z } from "zod";
import type { ClockSource } from "@downcity/agent";
import type { BlockDefinition, BlockWatchSource, BlockWatches } from "../block/index.js";
import type { ClockEvent, ClockReceiver, DailyOptions } from "../types/clock/Clock.js";
import { CronTriggerEngine } from "./CronTrigger.js";

const absolute = z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)))
  .transform(value => new Date(value).toISOString());
const zone = z.string().trim().min(1).refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return !/^[+-]/u.test(value); }
  catch { return false; }
}, "Invalid time zone");
export const clock_source = z.discriminatedUnion("watch", [
  z.strictObject({ watch: z.literal("clock.at"), at: absolute }),
  z.strictObject({ watch: z.literal("clock.daily"), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u), timezone: zone }),
]);

/** 构建来源描述，不在模块装载期间启动计时器。 */
export const clock = Object.freeze({
  at: (at: string): ClockSource => clock_source.parse({ watch: "clock.at", at }),
  daily: (time: string, options: DailyOptions): ClockSource =>
    clock_source.parse({ watch: "clock.daily", time, timezone: options.timezone }),
});

/** 重建当前发生项的最小输入。夏令时回拨产生的同一本地时刻拥有同一个 ID。 */
export function clock_event(on: ClockSource, occurred_at: number): ClockEvent {
  if (on.watch === "clock.at") return { id: on.at, occurred_at, fields: { at: on.at } };
  const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: on.timezone, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const parts = Object.fromEntries(calendar.formatToParts(occurred_at).map(item => [item.type, item.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return { id: `${on.timezone}/${date}`, occurred_at, fields: { date, time, timezone: on.timezone, weekday } };
}

/** 单次计时器按剩余时间分段，避免超过 Node 的有符号 32 位 timer 限制。 */
function start_at(source: BlockWatchSource): () => void {
  const on = clock_source.parse({ ...source.input, watch: "clock.at" });
  if (on.watch !== "clock.at") throw new Error("clock_at_required");
  const target = Date.parse(on.at);
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    const remaining = target - Date.now();
    if (source.abort_signal.aborted) return;
    if (remaining > 0) timer = setTimeout(schedule, Math.min(remaining, 3_600_000));
    else if (remaining > -60_000) void source.emit(clock_event(on, target));
  };
  timer = setTimeout(schedule, Math.max(0, Math.min(target - Date.now(), 3_600_000)));
  return () => clearTimeout(timer);
}

/** 每个 City 一份可重建的时间路由。停止只取消当前观察，不撤销其他接收者。 */
export class CityClock implements BlockDefinition {
  readonly name = "clock";
  readonly title = "Clock";
  readonly description = "Observe a single instant or a daily local time.";
  private disposed = false;
  private readonly receivers = new Map<string, Set<ClockReceiver>>();
  private readonly stops = new Map<string, () => void>();
  private readonly cron = new CronTriggerEngine();

  readonly watches = {
    at: {
      description: "One ISO 8601 instant with an explicit UTC offset.",
      input: { type: "object", required: ["at"], properties: { at: { type: "string", format: "date-time" } }, additionalProperties: false },
      output: { type: "object", required: ["at"], properties: { at: { type: "string" } } },
      start: (source: BlockWatchSource) => {
        if (this.disposed) throw new Error("clock_unavailable");
        return start_at(source);
      },
    },
    daily: {
      description: "Once per local calendar date at HH:mm in an IANA time zone.",
      input: { type: "object", required: ["time", "timezone"], properties: {
        time: { type: "string" }, timezone: { type: "string" } }, additionalProperties: false },
      output: { type: "object", required: ["date", "time", "timezone", "weekday"], properties: {
        date: { type: "string" }, time: { type: "string" }, timezone: { type: "string" }, weekday: { type: "integer", minimum: 1, maximum: 7 } } },
      start: (source: BlockWatchSource) => {
        if (this.disposed) throw new Error("clock_unavailable");
        const on = clock_source.parse({ ...source.input, watch: "clock.daily" });
        if (on.watch !== "clock.daily") throw new Error("clock_daily_required");
        const id = crypto.randomUUID();
        const [hour, minute] = on.time.split(":").map(Number);
        this.cron.register({ id, expression: `${minute} ${hour} * * *`, timezone: on.timezone,
          execute: async date => {
            if (source.abort_signal.aborted) return;
            const event = clock_event(on, date.getTime());
            if (event.fields.time === on.time && Date.now() - event.occurred_at < 60_000) await source.emit(event);
          },
        });
        return () => this.cron.unregister(id);
      },
    },
  } satisfies BlockWatches;

  async initialize(): Promise<void> {
    if (this.disposed) throw new Error("clock_disposed");
    await this.cron.start();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const stop of this.stops.values()) stop();
    this.receivers.clear();
    this.stops.clear();
    await this.cron.stop();
  }

  observe(on: ClockSource, receive: ClockReceiver): () => void {
    const key = JSON.stringify(on);
    const group = this.receivers.get(key) ?? new Set<ClockReceiver>();
    group.add(receive);
    if (!this.receivers.has(key)) {
      const controller = new AbortController();
      const source: BlockWatchSource = {
        input: on.watch === "clock.at" ? { at: on.at } : { time: on.time, timezone: on.timezone },
        abort_signal: controller.signal,
        emit: async event => {
          if (controller.signal.aborted || event.occurred_at === undefined) return;
          const fact = { ...event, occurred_at: event.occurred_at };
          await Promise.allSettled([...group].map(send => send(fact)));
        },
      };
      const watch = on.watch === "clock.at" ? this.watches.at : this.watches.daily;
      const stop = watch.start(source);
      this.receivers.set(key, group);
      this.stops.set(key, () => { controller.abort(); stop(); });
    }
    return () => {
      if (!group.delete(receive) || group.size) return;
      this.stops.get(key)?.();
      this.stops.delete(key);
      this.receivers.delete(key);
    };
  }
}
