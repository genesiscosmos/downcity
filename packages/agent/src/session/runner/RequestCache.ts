/**
 * 普通请求的缓存诊断。只保留上一请求的逐消息摘要与字节数，不保留正文。
 * 代次连续不保证模型、工具或实际字节前缀一致；命中情况仅取自 Provider。
 */
import { createHash } from "node:crypto";
import type { ModelUsage, ModelCall } from "@downcity/type";
import type { SessionContextDiagnostics } from "@/types/session/SessionComposer.js";

/** 每个会话执行器独占一个计数器；每次请求尝试（含重试）开始时推进一次。 */
export class RequestPrefixTracker {
  private generation: string | undefined;
  private count = 0;

  private previous?: ReturnType<typeof prefix_snapshot>;

  observe(context: SessionContextDiagnostics | undefined, call: ModelCall, model: string) {
    const current = prefix_snapshot(call, model);
    const previous_call = this.previous;
    this.previous = current;
    let bytes = 0;
    if (previous_call?.config === current.config) {
      for (const [index, item] of current.messages.entries()) {
        if (previous_call.messages[index]?.digest !== item.digest) break;
        bytes += item.bytes;
      }
    }
    // 未派生的原始历史也可计数。诊断缺失时中断连续性，避免跨未知区间推断切换。
    const generation = context?.derivation_id || (context?.derived === false ? "original" : undefined);
    const previous = this.generation;
    const previous_count = this.count;
    this.generation = generation;
    if (!generation) {
      this.count = 0;
      return {};
    }
    const changed = previous !== generation;
    this.count = changed ? 1 : previous_count + 1;
    return {
      ...(previous_call ? { local_common_message_bytes: bytes } : {}),
      prefix_generation: generation,
      prefix_request_count: this.count,
      ...(previous ? { prefix_generation_changed: changed } : {}),
      ...(previous && changed ? { previous_prefix_request_count: previous_count } : {}),
    };
  }
}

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

/** 仅比较相同模型与工具下的完整消息 JSON；Provider 编码和账号缓存范围可能不同。 */
function prefix_snapshot(call: ModelCall, model: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest("base64");
  return {
    config: digest(JSON.stringify([model, call.tools, call.response_format])),
    messages: call.messages.map(message => {
      const value = JSON.stringify(message);
      return { digest: digest(value), bytes: Buffer.byteLength(value) };
    }),
  };
}
