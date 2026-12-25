/**
 * 普通请求的目标水位规划。按完整单元二分查找预计可达标的最短前缀，
 * 只对选区生成摘要；发布前必须用真实摘要、引用和尾部重新投影并复测。
 */
import type { SessionContextAdvanceInput } from "@/types/session/SessionComposer.js";
import type { StableContextUnit } from "@/types/session/ContextCheckpoint.js";
import { measure_request } from "@/session/context/ContextBudget.js";
import { compaction_limits } from "@/session/context/ContextPolicy.js";
import { to_system_messages } from "@/session/context/projection/ModelProjection.js";
import { collect_retained_inputs } from "@/session/context/projection/ContextRetention.js";
import { project_context, type ContextProjection } from "@/session/context/projection/ContextProjection.js";

/** 对原请求和候选都执行全量投影。未达发布条件时返回具体阻塞原因。 */
export async function plan_context(input: SessionContextAdvanceInput, previous: ContextProjection | null,
  units: readonly StableContextUnit[], output_limit: number, generation: string) {
  const snapshot = input.request_snapshot;
  if (!snapshot) throw new Error("Compact requires a regular request snapshot");
  const { base, fragments, attachment_root } = snapshot;
  const measure = async (checkpoint: ContextProjection | null) => {
    input.abort_signal?.throwIfAborted();
    const context = await project_context(input.history, checkpoint, input.session.project_root, attachment_root, fragments);
    return measure_request({ ...base, messages: context.messages,
      system: [...base.system, ...to_system_messages(context.context_system_blocks)] });
  };
  const { estimated_input_tokens: before, input_budget } = await measure(previous);
  const limits = compaction_limits(input.trigger, before, input_budget);
  const fixed = measure_request({ ...base, messages: [] }).estimated_input_tokens;
  const ceiling = input_budget ?? before;
  const thrashing_count = input.trigger === "usage_pressure"
    ? input.observe_cooldown?.(generation, base.model.id, base.context_window ?? base.model.context_window, before) ?? 0 : 0;
  if (thrashing_count) return { status: "skipped" as const, limits, fixed, thrashing_count,
    reason: "cooldown" as const, detail: "Waiting for 5% input growth after the previous compaction attempt" };
  if (fixed >= limits.publish_limit) return { status: "skipped" as const, limits, fixed,
    reason: "fixed_over_limit" as const, detail: `Fixed input ${fixed} leaves no room under publish limit ${limits.publish_limit}` };
  const allowance = Math.floor(Math.max(0, ceiling - fixed) * 0.15);
  const candidate = async (count: number, summary: string) => {
    const boundary = units[count - 1]!;
    return {
      through_message_id: boundary.message.message_id,
      through_message_sequence: boundary.message.sequence,
      through_part_sequence: boundary.part.sequence,
      retained: await collect_retained_inputs(previous?.retained ?? [], units, boundary, allowance),
      summary,
    };
  };
  // 只为预选预留建议篇幅；生成后永远使用实际文本，而非用预留量判断收益。
  const reserve = Math.min(Math.floor(output_limit / 2), Math.ceil(before * 0.08));
  const estimate = async (count: number) => (await measure(await candidate(count, "…"))).estimated_input_tokens;
  const floor = await estimate(units.length);
  // 即便保护尾部已超过选区目标，只要仍有发布空间，就用最大完整前缀尝试。
  if (floor > limits.publish_limit) return { status: "skipped" as const, limits, fixed,
    reason: "protected_tail_over_limit" as const, detail: `Protected input ${floor} exceeds publish limit ${limits.publish_limit}` };
  let low = 1;
  let high = units.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (await estimate(mid) + reserve <= limits.target) high = mid;
    else low = mid + 1;
  }
  return { status: "ready" as const, count: low, candidate, measure, limits, fixed };
}
