/**
 * 双时刻规则只扩展每日来源。开工和截止共用日历日期，不共用请求 ID。
 * 交付使用截止轮已提交的正文和规则固定的目标，绝不从协作者输出中解析地址或命令。
 */
import { SessionBusyError, type Agent } from "@downcity/agent";
import type { SessionProgramInput } from "@downcity/type";
import type { CityClock } from "../clock/Clock.js";
import type { ClockReceiver } from "../types/clock/Clock.js";
import type { HookRecord, HookRun } from "../types/hooks/HookRuntime.js";
import type { CityProgramContext } from "../city/types/City.js";
import { is_clock } from "./HookStore.js";
import { z } from "zod";

/** 任一计时器装配失败都撤销已经装配的部分。相同的时间仍由 CityClock 共享。 */
export function observe_schedule(clock: CityClock, { on, deadline }: HookRecord["rule"], receive: ClockReceiver,
  finish: ClockReceiver): () => void {
  if (!is_clock(on)) throw new Error("clock_required");
  const stop = clock.observe(on, receive);
  if (!deadline || on.watch !== "clock.daily") return stop;
  try {
    const stop_deadline = clock.observe({ ...on, time: deadline.time }, finish);
    return () => { stop_deadline(); stop(); };
  } catch (error) { stop(); throw error; }
}

/** 只归并同一规则版本的开工记录；改过目标或暂停恢复后不继承旧版工作。 */
export function opening(item: HookRecord, issue: string) {
  return item.runs.find(run => run.phase === "start" && run.version === item.version && run.issue === issue);
}

/** 交付与核对使用同一身份；只读分支永远不能创建发件记录。 */
export async function report_action(context: CityProgramContext, item: HookRecord, run: HookRun, text: string | null) {
  const target = item.rule.deadline?.messenger;
  if (!target || run.phase !== "deadline" || !run.issue || (text !== null && !text.trim())) throw new Error("hook_report_invalid");
  const identity = { ...target, once_key: JSON.stringify(["daily", item.rule.id, run.issue]) };
  const receipt = text === null
    ? await context.run_action("messenger", "receipt", identity)
    : await context.run_action("messenger", "send", { ...identity, content: [{ type: "text", text }] });
  if (!receipt.success) throw new Error("hook_delivery_failed");
  const value = report_receipt.parse(receipt.data);
  return { kind: "done" as const, value };
}

/** 交付程序只保留发件身份与状态，避免将原始平台数据写入 Session。 */
export const report_receipt = z.object({
  delivery_id: z.string().min(1),
  status: z.enum(["pending", "sending", "retry_wait", "delivered", "failed"]),
});

/** 只有明确未受理的占用冲突可以等原 Turn 释放。关闭或撤销时取消等待，绝不重试已返回的句柄。 */
export async function submit_deadline(session: Awaited<ReturnType<Agent["sessions"]["ensure_session"]>>,
  input: SessionProgramInput, signal: AbortSignal, waiting: (busy: boolean) => void) {
  for (;;) {
    signal.throwIfAborted();
    try { return await session.execute(input); }
    catch (error) {
      if (!(error instanceof SessionBusyError)) throw error;
      let wake!: () => void;
      const ready = new Promise<void>(resolve => { wake = resolve; });
      const unsubscribe = session.subscribe(event => {
        if (event.variant === "session" && event.type === "runtime" && !event.live_execution) wake();
      });
      signal.addEventListener("abort", wake, { once: true });
      try {
        // 先登记再检查，覆盖拒绝与订阅之间已经结算的情况。
        signal.throwIfAborted();
        if ((await session.status()).live_execution) { waiting(true); await ready; }
      } finally {
        waiting(false);
        unsubscribe();
        signal.removeEventListener("abort", wake);
      }
    }
  }
}
