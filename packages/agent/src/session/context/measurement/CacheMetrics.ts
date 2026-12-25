/** 仅报告 Provider 返回的缓存读写数据，不推断缺失值，不参与预算决策。 */
import type { ModelUsage } from "@downcity/type";

/** 未报告读取量时返回 undefined，只有显式零读取才代表零命中。 */
export function provider_cache_ratio(usage?: ModelUsage): number | undefined {
  return usage?.cached_input_tokens !== undefined && usage.input_tokens !== undefined && usage.input_tokens > 0
    ? usage.cached_input_tokens / usage.input_tokens : undefined;
}

/** 输入来自协议校验后的累计用量；总输入包含缓存，缺失或零分母不能算命中率。 */
export function provider_cache_diagnostic(usage?: ModelUsage) {
  if (!usage) return {};
  const { input_tokens, cached_input_tokens, cache_write_tokens } = usage;
  const ratio = provider_cache_ratio(usage);
  return {
    cache_usage_source: "provider_usage",
    ...(input_tokens !== undefined ? { provider_input_tokens: input_tokens } : {}),
    ...(cached_input_tokens !== undefined ? { cache_read_tokens: cached_input_tokens } : {}),
    ...(cache_write_tokens !== undefined ? { cache_write_tokens } : {}),
    ...(ratio !== undefined ? { cache_hit_ratio: ratio } : {}),
  };
}
