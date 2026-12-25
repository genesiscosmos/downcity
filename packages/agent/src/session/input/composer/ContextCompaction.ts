/**
 * 单次 Session 摘要执行器。
 * 固定旧摘要与稳定历史，按普通请求水位规划最短完整前缀。仅成功尝试的完整边界
 * 和非空摘要一起提交，失败、取消、未完成输出都不推进 checkpoint。
 * 窗口未知时只响应手动压缩或 Provider 超限恢复，不进行窗口预算裁剪。
 */
import { ModelStreamFailure } from "@/model/ModelStreamFailure.js";
import { project_summary_part } from "@/model/messages/SessionModelMessages.js";
import { generate_model_once } from "@/model/ModelGenerate.js";
import { execute_model_request, MODEL_RECOVERY_TIMEOUT_MS } from "@/model/ModelRequestRunner.js";
import type { SessionContextAdvanceInput } from "@/types/session/SessionComposer.js";
import type { CompactionSkipped, ContextCompactionDiagnostic, ContextSummaryUnit } from "@/types/session/ContextCompaction.js";
import type { SessionMessage } from "@downcity/type";
import type { ContextCheckpointRow } from "@/types/session/ContextCheckpoint.js";
import { provider_cache_diagnostic } from "@/session/runner/RequestCache.js";
import { plan_context } from "./ContextPlan.js";
import { render_summary_text } from "./ContextSummaryText.js";
import { collect_stable_units } from "./AdaptiveContextParts.js";
import { insert_checkpoint, read_latest_checkpoint } from "./AdaptiveContextCheckpoint.js";
import { build_session_summary_messages, MAX_SUMMARY_OUTPUT_TOKENS } from "./ContextSummaryPrompts.js";

import { estimate_context_tokens } from "./ContextTokenBudget.js";
import { context_budget } from "@/session/runner/RequestBudget.js";
import { evaluate_candidate, is_hard_recovery } from "@/session/runner/ContextPolicy.js";

/** 受模型请求的共同恢复时限约束，首轮也计入次数。 */
const MAX_SUMMARY_ATTEMPTS = 3;

/** 为缩批保留时间，所有尝试仍共享模型执行器的总时限。 */
const SUMMARY_ATTEMPT_MS = 300_000;

/** 已达到输出上限的部分摘要不能落库；允许缩小输入后重新生成。 */
class SummaryLengthFailure extends ModelStreamFailure {
  constructor() {
    super({ code: "provider_error", message: "Context summary reached its output limit", retryable: true }, true);
  }
}

/** Compact 无法推进时携带稳定原因，避免预检把所有失败都归为同一类。 */
export class ContextCompactionUnavailableError extends Error {
  /** 供请求预检识别的稳定错误码。 */
  readonly code = "context_compaction_unavailable";

  constructor(reason: string) {
    super(`Context compaction unavailable: ${reason}`);
    this.name = "ContextCompactionUnavailableError";
  }
}

/** 活动尾部由稳定单元选择器保护，已覆盖的原文由独立保留策略选择。 */
export async function compact_context(input: SessionContextAdvanceInput, composer_name: string): Promise<boolean> {
  const started = performance.now();
  const elapsed = () => Math.ceil(performance.now() - started);
  const model = input.model;
  const skip = async (reason: string, detail: string, metrics: Partial<CompactionSkipped> = {}) => {
    await report(input, { ...metrics, phase: "skipped", model_id: model?.id, reason, detail, compaction_latency_ms: elapsed() });
    return unavailable_or_false(input, reason, detail);
  };
  if (!model) return skip("model_unavailable", "No model is configured for compaction");
  input.abort_signal?.throwIfAborted();
  const window = input.context_window ?? model.context_window;
  const output_limit = window && window > 0
    ? Math.min(MAX_SUMMARY_OUTPUT_TOKENS, Math.max(1, Math.floor(window / 4)))
    : MAX_SUMMARY_OUTPUT_TOKENS;
  const { input_budget: budget } = context_budget(window, output_limit);
  // 无窗口时缺少主动压缩依据；手动请求与上游明确超限仍可选择稳定历史生成摘要。
  if (budget === null && (input.trigger === "request_budget" || input.trigger === "usage_pressure")) {
    return skip("unknown_budget", "The model context window is unknown");
  }
  const checkpoint = await read_latest_checkpoint(input.derived);
  const guard = input.checkpoint_guard;
  if (!guard) throw new Error("Missing context checkpoint guard");
  const stable = collect_stable_units(input.history, checkpoint);
  const generation = checkpoint?.checkpoint_id ?? "original";
  if (!stable.length) return skip("no_stable_units", describe_stability_blocker(input.history, checkpoint), { prefix_generation: generation });
  const plan = await plan_context(input, checkpoint, stable, output_limit, generation);
  const { limits } = plan;
  const metrics = {
    prefix_generation: generation, regular_input_budget: limits.input_budget, fixed_request_tokens: plan.fixed,
    pre_compaction_estimated_tokens: limits.before, target_input_tokens: limits.target, publish_limit_tokens: limits.publish_limit,
  };
  if (plan.status === "skipped") return skip(plan.reason, plan.detail, { ...metrics, thrashing_count: plan.thrashing_count });
  const units: ContextSummaryUnit[] = [];
  for (const candidate of stable.slice(0, plan.count)) {
    input.abort_signal?.throwIfAborted();
    const records: string[] = [];
    for (const part of candidate.parts) {
      const projected = await project_summary_part(candidate.message, part);
      const text = render_summary_text(projected);
      if (text.trim()) records.push(text);
    }
    units.push({ ...candidate, text: records.join("\n\n") });
  }
  if (!units.some(unit => unit.text)) return skip("no_projectable_text", "Stable history has no projectable text", metrics);
  let summary = checkpoint?.summary ?? "";
  let attempts = 0;
  let offset = 0;
  let batch = 0;
  input.abort_signal?.throwIfAborted();
  await input.on_advance_start?.();
  // 分批结果仅存在于内存。不同批次、缩批和瞬时错误共用次数与截止时间。
  while (offset < units.length && attempts < MAX_SUMMARY_ATTEMPTS) {
    const remaining_ms = MODEL_RECOVERY_TIMEOUT_MS - elapsed();
    if (remaining_ms <= 0) throw new Error("Compact recovery budget exhausted");
    batch++;
    let target = units.length - offset;
    const { diagnostic, text } = await execute_model_request({
      request_kind: "history_compaction",
      abort_signal: input.abort_signal,
      on_failure: input.on_model_request_failure,
      max_attempts: MAX_SUMMARY_ATTEMPTS - attempts,
      recovery_timeout_ms: remaining_ms,
      should_retry: error => {
        // 只缩小本次完整前缀；剩余原文仍交给下一轮预检。
        if (error.code === "context_length_exceeded" || error.code === "provider_timeout" || error instanceof SummaryLengthFailure) {
          if (target <= 1) return false;
          target = Math.floor(target / 2);
          return true;
        }
        return error.status_code === undefined
          ? !/\b(?:HTTP|status)\s*:?\s*(?:400|401|403|404|422)\b/i.test(error.message)
          : ![400, 401, 403, 404, 422].includes(error.status_code);
      },
      execute_attempt: async signal => {
        attempts++;
        const { messages, boundary, estimated_input_tokens, unit_count } = fit_summary(summary, units.slice(offset), target, budget, output_limit);
        target = unit_count;
        const diagnostic: ContextCompactionDiagnostic = {
          model_id: model.id, phase: "request", attempt: attempts, unit_count, batch,
          ...metrics, compaction_latency_ms: elapsed(),
          input_characters: messages.flatMap(message => message.content)
            .reduce((count, part) => count + (part.type === "text" ? part.text.length : 0), 0),
          estimated_input_tokens, input_message_count: messages.length, input_budget: budget,
          from_message_sequence: units[offset]!.message.sequence,
          through_message_sequence: boundary.message.sequence,
          through_part_sequence: boundary.part.sequence,
        };
        await report(input, diagnostic);
        const timeout = AbortSignal.timeout(SUMMARY_ATTEMPT_MS);
        const attempt_signal = AbortSignal.any([signal, timeout]);
        try {
          attempt_signal.throwIfAborted();
          const result = await generate_model_once(model, { messages, max_output_tokens: output_limit }, attempt_signal);
          attempt_signal.throwIfAborted();
          Object.assign(diagnostic, provider_cache_diagnostic(result.usage));
          if (result.tool_calls.length) throw new Error("Context summary cannot contain tool calls");
          if (result.finish_reason === "length") throw new SummaryLengthFailure();
          if (result.finish_reason !== "stop") throw new Error(`Context summary was not completed (finish_reason=${result.finish_reason})`);
          const text = result.text.trim();
          if (!text) throw new Error("Context summary model returned an empty result");
          validate_summary(text);
          return { diagnostic, text };
        } catch (cause) {
          const error = timeout.aborted && !signal.aborted
            ? new ModelStreamFailure({ code: "provider_timeout", timeout_phase: "total", retryable: true,
                message: `Context summary attempt timed out after ${SUMMARY_ATTEMPT_MS} ms` }, false)
            : cause;
          await report(input, {
            ...diagnostic, phase: "failed", compaction_latency_ms: elapsed(), error: String(error),
            ...(error instanceof ModelStreamFailure ? { error_code: error.code, provider_request_id: error.provider_request_id } : {}),
          });
          throw error;
        }
      },
    });
    offset += diagnostic.unit_count;
    summary = text;
    const candidate = await plan.candidate(offset, text);
    const after = (await plan.measure(candidate)).estimated_input_tokens;
    Object.assign(diagnostic, { post_compaction_estimated_tokens: after, compaction_latency_ms: elapsed() });
    input.abort_signal?.throwIfAborted();
    const decision = evaluate_candidate(limits, after, offset < units.length && attempts < MAX_SUMMARY_ATTEMPTS);
    if (decision === "stage") {
      await report(input, { ...diagnostic, phase: "staged" });
      continue;
    }
    if (decision !== "publish") {
      const detail = `Candidate input ${after} exceeds publish limit ${limits.publish_limit} (target ${limits.target})`;
      await report(input, { ...diagnostic, phase: "failed", error_code: decision, error: detail });
      return unavailable_or_false(input, decision, detail);
    }
    // 存储失败绝不触发摘要模型重试。
    const boundary = units[offset - 1]!;
    try {
      await insert_checkpoint(input.derived, candidate, guard, checkpoint?.checkpoint_id ?? null);
    } catch (cause) {
      input.abort_signal?.throwIfAborted();
      const error = `Failed to save context summary at message ${boundary.message.sequence}, part ${boundary.part.sequence}: ${String(cause)}`;
      await report(input, { ...diagnostic, phase: "failed", error, error_code: "checkpoint_write_failed" });
      throw new Error(error, { cause });
    }
    await report(input, { ...diagnostic, phase: "completed" });
    return true;
  }
  throw new Error("Compact exhausted the summary attempts without a candidate");
}

/** 约束摘要结构与边界，拒绝省略章节、嵌入伪造的摘要结束标签或无内容的输出。 */
function validate_summary(text: string): void {
  const sections = text.split(/^#{2} /m);
  const headings = ["Goal", "Constraints", "Progress", "Key Decisions", "Next Steps", "Critical Context"];
  if (sections.length !== headings.length + 1 || sections[0]!.trim() || /<\/?session-context-summary>/i.test(text)
    || headings.some((name, index) => {
      const [heading, ...body] = sections[index + 1]!.split("\n");
      return heading?.trim() !== name || !body.join("\n").trim();
    })) throw new Error("Invalid structured context summary");
}
/** 先尝试完整目标；确实超预算才二分查找可容纳的最长前缀，避免逐条裁剪并重复序列化。 */
function fit_summary(summary: string, units: readonly ContextSummaryUnit[], target: number, budget: number | null, output_limit: number) {
  const build = (count: number) => {
    const messages = build_session_summary_messages(summary, units.slice(0, count).map(unit => unit.text), output_limit);
    const estimated_input_tokens = estimate_context_tokens(JSON.stringify({ messages })) + messages.length * 16;
    return { messages, estimated_input_tokens, unit_count: count, boundary: units[count - 1]! };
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

/** 硬恢复必须保留阻塞阶段与原因；主动维护和手动操作将详情交给 Action。 */
function unavailable_or_false(input: SessionContextAdvanceInput, reason: string, detail: string): false {
  if (is_hard_recovery(input.trigger)) throw new ContextCompactionUnavailableError(`[${reason}] ${detail}`);
  return false;
}

/** 解释稳定历史为空的最常见边界，避免把 streaming 和当前尾部混为一谈。 */
function describe_stability_blocker(
  history: readonly SessionMessage[],
  checkpoint: ContextCheckpointRow | null,
): string {
  if (!history.length) return "canonical history is empty";
  const latest_message = history.at(-1);
  if (latest_message?.role === "agent" && latest_message.state !== "done") {
    return "the latest agent message is still streaming";
  }
  if (checkpoint && history.every(message => message.sequence <= checkpoint.through_message_sequence)) {
    return "the checkpoint already covers all available history";
  }
  return "all available history is protected as the current request tail or is not a complete stable unit";
}

/** 诊断不参与领域提交，观测失败不能改变压缩结果。 */
async function report(input: SessionContextAdvanceInput, diagnostic: ContextCompactionDiagnostic): Promise<void> {
  try { await input.on_compaction_diagnostic?.(diagnostic); } catch { /* 观测不影响摘要。 */ }
}
