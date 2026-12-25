/**
 * 普通请求的前缀诊断与输入计量基线。只保留上一请求的指纹、规模和模型身份，不保留正文。
 * 代次连续不保证模型、工具或实际字节前缀一致；命中情况仅取自 Provider。
 */
import { createHash } from "node:crypto";
import type { ModelUsage, ModelCall } from "@downcity/type";
import type { SessionStepExecutionInput } from "@/types/session/SessionExecution.js";
import type { RequestTokenMeasurement } from "./RequestTokenEstimate.js";

/** 每个会话执行器独占一个计数器；每次请求尝试（含重试）开始时推进一次。 */
export class RequestPrefixTracker {
  private generation: string | undefined;
  private count = 0;

  private previous?: ReturnType<typeof prefix_snapshot>;

  private input_tokens?: number;

  /** 每个尝试先取消上一基线，失败、取消和缺失 usage 均不能沿用旧值。 */
  observe(step: SessionStepExecutionInput, call: ModelCall) {
    this.input_tokens = undefined;
    const current = prefix_snapshot(step, call);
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
    const generation = prefix_generation(step);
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

  /** 串行执行器仅在响应提交后绑定本次 Provider 总输入；缓存读取已经包含在其中。 */
  commit(usage?: ModelUsage) {
    const tokens = usage?.input_tokens;
    this.input_tokens = tokens && Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined;
  }

  /** 只读预检。完整匹配上次稳定消息后，只为新增输入和变化的临时参考计费。 */
  estimate(step: SessionStepExecutionInput, call: ModelCall, measurement: RequestTokenMeasurement) {
    const previous = this.previous;
    if (!previous || !this.input_tokens || !this.generation || this.generation !== prefix_generation(step)
      || previous.model !== step.model || previous.config !== request_config(step, call)) return;
    const start = previous.messages.length - Number(previous.trailing);
    const trailing = has_block_tail(step, call);
    if (start < 1 || call.messages.length - Number(trailing) < start) return;
    const matches = (index: number, prior: number) =>
      digest(measurement.message_json(call.messages[index])) === previous.messages[prior].digest;
    for (let i = 0; i < start; i++) if (!matches(i, i)) return;
    // 同一参考移动到新历史之后只算一次。变化或移除时不从实测基线猜扣旧参考。
    const same_tail = previous.trailing && trailing && matches(call.messages.length - 1, start);
    const added = call.messages.slice(start, same_tail ? -1 : undefined);
    if (added.some(message => message.role === "system")) return;
    return { baseline_input_tokens: this.input_tokens, incremental_input_tokens: measurement.estimate_append(added) };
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

function digest(value: string) {
  return createHash("sha256").update(value).digest("base64");
}

function prefix_generation(step: SessionStepExecutionInput) {
  const context = step.context_diagnostics;
  return context?.derivation_id || (context?.derived === false ? "original" : undefined);
}

/** 非消息参数全部参与比较，包括工具、响应格式和显式输出上限。 */
function request_config(step: SessionStepExecutionInput, call: ModelCall) {
  const { messages, ...options } = call;
  const { model, context_window, context_diagnostics } = step;
  return digest(JSON.stringify([model.id, model.binding_id, context_window ?? model.context_window,
    context_diagnostics?.composer_name, options]));
}

function has_block_tail(step: SessionStepExecutionInput, call: ModelCall) {
  return step.context_diagnostics?.trailing_block_context === true && call.messages.at(-1)?.role === "user";
}

/** 仅比较相同模型与工具下的完整消息 JSON；Provider 编码和账号缓存范围可能不同。 */
function prefix_snapshot(step: SessionStepExecutionInput, call: ModelCall) {
  return {
    model: step.model,
    config: request_config(step, call),
    trailing: has_block_tail(step, call),
    messages: call.messages.map(message => {
      const value = JSON.stringify(message);
      return { digest: digest(value), bytes: Buffer.byteLength(value) };
    }),
  };
}
