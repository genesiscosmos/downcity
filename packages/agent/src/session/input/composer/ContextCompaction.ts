/**
 * 单次 Session 摘要执行器。
 * 固定旧摘要与稳定历史，在同一恢复预算内逐次缩小目标前缀。仅成功尝试的完整边界
 * 和非空摘要一起提交，失败、取消、未完成输出都不推进 checkpoint。
 * 窗口未知时只响应手动压缩或 Provider 超限恢复，不进行窗口预算裁剪。
 */
import { ModelStreamFailure } from "@/model/ModelStreamFailure.js";
import { project_summary_part } from "@/model/messages/SessionModelMessages.js";
import { generate_model_once } from "@/model/ModelGenerate.js";
import { execute_model_request } from "@/model/ModelRequestRunner.js";
import type { SessionContextAdvanceInput } from "@/types/session/SessionComposer.js";
import type { ContextCompactionDiagnostic, ContextSummaryUnit } from "@/types/session/ContextCompaction.js";
import { render_summary_text } from "./ContextSummaryText.js";
import { collect_stable_units } from "./AdaptiveContextParts.js";
import { insert_checkpoint, read_latest_checkpoint } from "./AdaptiveContextCheckpoint.js";
import { build_session_summary_messages, CONTEXT_SUMMARY_OUTPUT_RESERVE_TOKENS } from "./ContextSummaryPrompts.js";

import { estimate_context_tokens, select_compaction_target } from "./ContextTokenBudget.js";

/** 单次输入在实际模型窗口之外预留的协议余量。 */
const CONTEXT_SAFETY_TOKENS = 2_048;

/** 每档均相对于同一份稳定历史的估算 token 总量，不按上一次选区递减。 */
const COMPACTION_RATIOS = [0.65, 0.60, 0.55] as const;

/** 近期 10k 为保留软目标；预算恢复允许消费更短尾部。 */
export async function compact_context(input: SessionContextAdvanceInput, composer_name: string): Promise<boolean> {
  const model = input.model;
  if (!model) return false;
  input.abort_signal?.throwIfAborted();
  const window = input.context_window ?? model.context_window;
  const budget = window && window > 0
    ? window - CONTEXT_SUMMARY_OUTPUT_RESERVE_TOKENS - Math.max(CONTEXT_SAFETY_TOKENS, Math.ceil(window * 0.05))
    : null;
  // 无窗口时缺少主动压缩依据；手动请求与上游明确超限仍可选择稳定历史生成摘要。
  if (budget === null && (input.trigger === "request_budget" || input.trigger === "usage_pressure")) return false;
  const checkpoint = await read_latest_checkpoint(input.derived);
  const units: ContextSummaryUnit[] = [];
  for (const candidate of collect_stable_units(input.history, checkpoint)) {
    input.abort_signal?.throwIfAborted();
    const records: string[] = [];
    for (const part of candidate.parts) {
      const projected = await project_summary_part(candidate.message, part);
      const text = render_summary_text(projected);
      if (text.trim()) records.push(text);
    }
    // 同一 Step 的多个 Tool 结果保持为一个单元，任何选取和预算裁剪都不能拆开。
    if (records.length) units.push({ ...candidate, text: records.join("\n\n") });
  }
  if (units.length === 0) return false;
  const summary = checkpoint?.summary ?? "";
  const force = input.trigger === "request_budget" || input.trigger === "provider_context_limit";
  const sizes = units.map(unit => estimate_context_tokens(unit.text));
  const targets = COMPACTION_RATIOS.map(ratio => select_compaction_target(sizes, ratio, force));
  if (!targets[0]) return false;
  input.abort_signal?.throwIfAborted();
  await input.on_advance_start?.();
  const { boundary, diagnostic, text } = await execute_model_request({
    request_kind: "history_compaction",
    abort_signal: input.abort_signal,
    on_failure: input.on_model_request_failure,
    max_attempts: COMPACTION_RATIOS.length,
    should_retry: error => error.status_code === undefined
      ? !/\b(?:HTTP|status)\s*:?\s*(?:400|401|403|404|422)\b/i.test(error.message)
      : ![400, 401, 403, 404, 422].includes(error.status_code),
    execute_attempt: async (signal, attempt) => {
      const { messages, boundary, estimated_input_tokens } = fit_summary(summary, units, targets[attempt - 1]!, budget);
      const diagnostic: ContextCompactionDiagnostic = {
        model_id: model.id, phase: "request", attempt, target_ratio: COMPACTION_RATIOS[attempt - 1]!,
        input_characters: messages.flatMap(message => message.content)
          .reduce((count, part) => count + (part.type === "text" ? part.text.length : 0), 0),
        estimated_input_tokens, input_message_count: messages.length, input_budget: budget,
        from_message_sequence: units[0]!.message.sequence,
        through_message_sequence: boundary.message.sequence,
        through_part_sequence: boundary.part.sequence,
      };
      await report(input, diagnostic);
      try {
        signal.throwIfAborted();
        const result = await generate_model_once(model, { messages }, signal);
        signal.throwIfAborted();
        if (result.finish_reason !== "stop") throw new Error(`Context summary was not completed (finish_reason=${result.finish_reason})`);
        const text = result.text.trim();
        if (!text) throw new Error("Context summary model returned an empty result");
        return { boundary, diagnostic, text };
      } catch (error) {
        await report(input, {
          ...diagnostic, phase: "failed", error: String(error),
          ...(error instanceof ModelStreamFailure ? { error_code: error.code, provider_request_id: error.provider_request_id } : {}),
        });
        throw error;
      }
    },
  });
  // 写入不在模型重试范围内，存储失败不能触发重新生成。
  input.abort_signal?.throwIfAborted();
  await insert_checkpoint(input.derived, {
    through_message_id: boundary.message.message_id,
    through_message_sequence: boundary.message.sequence,
    through_part_sequence: boundary.part.sequence,
    summary: text,
  });
  await report(input, { ...diagnostic, phase: "completed" });
  return true;
}

/** 先尝试完整目标；确实超预算才二分查找可容纳的最长前缀，避免逐条裁剪并重复序列化。 */
function fit_summary(summary: string, units: readonly ContextSummaryUnit[], target: number, budget: number | null) {
  const build = (count: number) => {
    const messages = build_session_summary_messages(summary, units.slice(0, count).map(unit => unit.text));
    const estimated_input_tokens = estimate_context_tokens(JSON.stringify({ messages })) + messages.length * 16;
    return { messages, estimated_input_tokens, boundary: units[count - 1]! };
  };
  const preferred = build(target);
  if (budget === null || preferred.estimated_input_tokens <= budget) return preferred;
  let low = 1;
  let high = target - 1;
  let best: typeof preferred | undefined;
  while (low <= high) {
    const count = Math.floor((low + high) / 2);
    const candidate = build(count);
    if (candidate.estimated_input_tokens <= budget) {
      best = candidate;
      low = count + 1;
    } else high = count - 1;
  }
  if (!best) throw complete_unit_budget_error(units[0]!);
  return best;
}

/** 预算不足时报告完整单元位置，不降级为截断 Tool 结果或半个 Step。 */
function complete_unit_budget_error(unit: ContextSummaryUnit): Error {
  return new Error(`Summary request cannot fit one complete Step/input history unit with the existing summary and output reserve (message_sequence=${unit.message.sequence}, from_part_sequence=${unit.parts[0]!.sequence}, through_part_sequence=${unit.part.sequence})`);
}

/** 诊断不参与领域提交，观测失败不能改变压缩结果。 */
async function report(input: SessionContextAdvanceInput, diagnostic: ContextCompactionDiagnostic): Promise<void> {
  try { await input.on_compaction_diagnostic?.(diagnostic); } catch { /* 观测不影响摘要。 */ }
}
