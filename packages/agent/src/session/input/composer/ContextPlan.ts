/**
 * 普通请求的目标水位规划。按完整单元二分查找预计可达标的最短前缀，
 * 只对选区生成摘要；发布前必须用真实摘要、引用和尾部重新投影并复测。
 */
import type { SessionContextAdvanceInput } from "@/types/session/SessionComposer.js";
import type { StableContextUnit } from "@/types/session/ContextCheckpoint.js";
import { measure_request } from "@/session/runner/RequestBudget.js";
import { to_system_messages } from "./ComposerAssembly.js";
import { collect_retained_inputs } from "./ContextRetention.js";
import { project_context, type ContextProjection } from "./ContextProjection.js";

/** Compact 发布后的完整请求目标，取 30%～40% 区间的中位值。 */
export const COMPACTION_TARGET_RATIO = 0.35;

/** 手动压缩和未知窗口也必须有实质收益。小窗口按比例缩减原话预算。 */
export async function plan_context(input: SessionContextAdvanceInput, previous: ContextProjection | null,
  units: readonly StableContextUnit[], output_limit: number) {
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
  const fixed = measure_request({ ...base, messages: [] }).estimated_input_tokens;
  const ceiling = input_budget ?? before;
  const automatic = input.trigger === "usage_pressure";
  // 主动切换至少腾出有效输入的 10%；手动和明确超限时相对当前请求留出恢复空间。
  const goal = Math.min(Math.floor(ceiling * COMPACTION_TARGET_RATIO), Math.floor(before * (automatic ? 0.9 : 0.8)));
  if (fixed >= ceiling || (automatic && before < ceiling * 0.8)) return;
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
  // 不可压缩的当前输入和基础指令可能已经高于正常目标。仅硬恢复可放宽到可发送水位。
  const hard = input.trigger === "provider_context_limit" || input.trigger === "request_budget";
  const target = hard ? Math.min(ceiling, Math.floor(before * 0.95), Math.max(goal, floor + reserve)) : goal;
  if (floor >= target) return;
  let low = 1;
  let high = units.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (await estimate(mid) + reserve <= target) high = mid;
    else low = mid + 1;
  }
  return { count: low, candidate, measure, target, before, fixed };
}

/**
 * 每个 Session 独有的主动维护冷却。失败和无收益后等待至少 5% 的输入增长；
 * 模型、窗口或派生代次变化时重新评估。手动和硬恢复始终有各自的尝试机会。
 */
export class ContextCooldown {
  private key = "";
  private threshold = 0;
  private skipped = 0;

  observe(generation: string, model_id: string, window: number | undefined, tokens: number): number {
    const key = JSON.stringify([generation, model_id, window]);
    if (this.key === key && tokens < this.threshold) return ++this.skipped;
    this.key = key;
    this.threshold = tokens + Math.ceil(tokens * 0.05);
    this.skipped = 0;
    return 0;
  }
}
