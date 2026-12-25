/**
 * ContextPressure：上下文压力阈值判断。
 *
 * 实际用量与通过预检的输入估算统一以有效上下文窗口为分母。步骤间与轮末共用阈值，
 * 不改变发送请求前的硬预算，也不负责选择历史或提交摘要。
 */

/** 任一占比达到 90% 时，在下一次组装请求或成功轮末串行压缩。 */
export const CONTEXT_PRESSURE_RATIO = 0.90;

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

/** 判断实际用量或预检估算是否达到主动压缩阈值。 */
export function is_context_pressured(
  usage_ratio: number | null,
  cache_hit_ratio?: number,
): boolean {
  if (usage_ratio === null || !Number.isFinite(usage_ratio)) return false;
  // 能确认缓存覆盖不到一半时才提前维护；未知或高命中继续复用前缀。
  return usage_ratio >= (cache_hit_ratio !== undefined && cache_hit_ratio < 0.5 ? 0.85 : CONTEXT_PRESSURE_RATIO);
}

/** 读取非负数字。 */
function read_non_negative_number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
