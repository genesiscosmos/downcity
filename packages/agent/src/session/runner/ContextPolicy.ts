/**
 * 普通请求的压力、选区目标和发布规则。全部水位使用预留输出和安全余量之后的输入预算。
 * 真实总用量与缓存命中率仅用于诊断。这里不读取历史、不执行模型或提交存储。
 */
import type { ModelUsage } from "@downcity/type";
import type { SessionContextAdvanceTrigger } from "@/types/session/SessionComposer.js";
import type { SessionStepCheckpoint } from "@/types/session/SessionModelInput.js";

const PRESSURE_RATIO = 0.90;
const TARGET_RATIO = 0.35;
const NORMAL_LIMIT_RATIO = 0.40;
const RECOVERY_REMAINING_RATIO = 0.95;

/** 只有发送前的超预算和 Provider 明确拒绝才是强制恢复。 */
export function is_hard_recovery(trigger: SessionContextAdvanceTrigger) {
  return trigger === "request_budget" || trigger === "provider_context_limit";
}

/** 预算未知时只能由 Provider 拒绝或手动操作触发。刚好装得下时允许发送。 */
export function input_pressure(ratio: number | null | undefined) {
  if (ratio == null || !Number.isFinite(ratio)) return "unknown";
  if (ratio > 1) return "request_budget";
  return ratio >= PRESSURE_RATIO ? "usage_pressure" : "normal";
}

/** 预检先保可发送性。首步只有全量估算时等待 Provider 校准，避免冷启动误压缩。 */
export function preflight_decision(level: ReturnType<typeof input_pressure>, state: SessionStepCheckpoint["pressure"], calibrated: boolean) {
  if (level === "request_budget") return "request_budget";
  if (state === "pending") return "usage_pressure";
  if (level !== "usage_pressure" || state === "handled") return "send";
  return state === "initial" && !calibrated ? "await_usage" : "usage_pressure";
}

/** 响应已成功，超线只安排维护。总量只有扣掉已知输出后才能作为输入，避免重复预留。 */
export function response_pressure(usage: ModelUsage | undefined, budget: number | null, estimate?: number) {
  const measured = usage?.input_tokens ?? (usage?.total_tokens !== undefined && usage.output_tokens !== undefined
    ? usage.total_tokens - usage.output_tokens : undefined);
  const valid = measured !== undefined && measured > 0 && Number.isSafeInteger(measured);
  const pressure_ratio = budget && budget > 0 ? (valid ? measured / budget : estimate ?? null) : null;
  const level = input_pressure(pressure_ratio);
  return { pressure_ratio, pressure_source: valid ? "provider_input" : "estimate",
    pending: level === "usage_pressure" || level === "request_budget" };
}

/** 先给出选区目标和最终发布上限。未知窗口时按当前请求规模规划，不虚构可用容量。 */
export function compaction_limits(trigger: SessionContextAdvanceTrigger, before: number, input_budget: number | null) {
  const ceiling = input_budget ?? before;
  const hard = is_hard_recovery(trigger);
  const normal_limit = Math.min(before - 1, Math.floor(ceiling * NORMAL_LIMIT_RATIO));
  const publish_limit = hard ? Math.min(ceiling, Math.floor(before * RECOVERY_REMAINING_RATIO)) : normal_limit;
  const target = Math.min(publish_limit, Math.floor(ceiling * TARGET_RATIO));
  return { hard, before, input_budget, target, normal_limit, publish_limit };
}

/** 分批时达到正常水位就提前结束；仅选区或次数耗尽后允许按硬恢复上限发布。 */
export function evaluate_candidate(limits: ReturnType<typeof compaction_limits>, after: number, can_continue = false) {
  if (can_continue && after > Math.min(limits.normal_limit, limits.publish_limit)) return "stage";
  if (after <= limits.publish_limit) return "publish";
  if (limits.input_budget !== null && after > limits.input_budget) return "candidate_over_budget";
  if (limits.hard || after >= limits.before) return "insufficient_savings";
  return "above_normal_limit";
}

/** 读取 Provider usage 中的实际总 token。 */
export function resolve_usage_tokens(usage: unknown): number | null {
  if (!usage || typeof usage !== "object") return null;
  const record = usage as Record<string, unknown>;
  const total_tokens = read_non_negative_number(record.total_tokens ?? record.totalTokens);
  if (total_tokens !== null) return total_tokens;
  const input_tokens = read_non_negative_number(record.input_tokens ?? record.inputTokens);
  const output_tokens = read_non_negative_number(record.output_tokens ?? record.outputTokens);
  if (input_tokens === null && output_tokens === null) return null;
  return (input_tokens ?? 0) + (output_tokens ?? 0);
}

/** 计算真实 usage 占当前模型上下文窗口的比例。 */
export function resolve_usage_ratio(
  usage: unknown,
  context_window: number | undefined,
): number | null {
  if (!Number.isSafeInteger(context_window) || Number(context_window) <= 0) return null;
  const used_tokens = resolve_usage_tokens(usage);
  return used_tokens === null ? null : used_tokens / Number(context_window);
}

/** 读取非负数字。 */
function read_non_negative_number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
