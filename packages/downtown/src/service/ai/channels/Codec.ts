/** 标准协议共用的 JSON、计量与工具输入解析；不决定协议终态。 */
import type { ModelJsonValue, ModelUsage, ModelToolResultPart, ModelProviderMetadata, ModelError } from "@downcity/type";
import type { ParsedToolInput } from "../../../types/StandardAIProtocol.js";
import type { AIChannelStreamInput } from "../../../types/AI.js";
export function record(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
}
export function parse_frame(data: string): Record<string, any> {
  try { const value = JSON.parse(data); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); return value; }
  catch { throw stream_error("provider_error", "Model provider returned an invalid SSE JSON event"); }
}
/** 部分计量仅保留实际报告字段，且只在输入输出齐全时派生总计。 */
export function usage_from(value: unknown, chat = false): ModelUsage | undefined {
  const raw = record(value); const result: ModelUsage = {};
  const fields = { input_tokens: chat ? raw.prompt_tokens : raw.input_tokens, output_tokens: chat ? raw.completion_tokens : raw.output_tokens,
    total_tokens: raw.total_tokens, cached_input_tokens: chat ? record(raw.prompt_tokens_details).cached_tokens : record(raw.input_tokens_details).cached_tokens,
    reasoning_tokens: chat ? record(raw.completion_tokens_details).reasoning_tokens : record(raw.output_tokens_details).reasoning_tokens };
  for (const [key, item] of Object.entries(fields)) {
    if (item === undefined || item === null) continue;
    if (!Number.isSafeInteger(item) || item < 0) throw new Error(`Invalid token usage: ${key} must be a non-negative safe integer`);
    (result as Record<string, number>)[key] = item;
  }
  if (result.input_tokens !== undefined && result.output_tokens !== undefined) result.total_tokens ??= result.input_tokens + result.output_tokens;
  return Object.keys(result).length ? result : undefined;
}
export function tool_input(text: string): ParsedToolInput {
  try { return { input: JSON.parse(text) as ModelJsonValue }; }
  catch { return { input: {}, input_error: "Model generated invalid JSON tool input" }; }
}
export function tool_result(parts: ModelToolResultPart[]): string {
  if (parts.some((part) => part.type === "file")) throw new Error("File tool results are not supported by this protocol");
  return parts.map((part) => part.type === "text" ? part.text : JSON.stringify(part.type === "json" ? part.value : part)).join("\n");
}
/** 不允许服务端选项绕过标准 ModelCall 或连接边界。 */
export function provider_options(input: AIChannelStreamInput, allowed: readonly string[]): Record<string, ModelJsonValue> {
  const options = input.provider_options ?? {};
  for (const [key, value] of Object.entries(options)) {
    if (!allowed.includes(key)) throw new Error("Unsupported provider option");
    // structuredClone 并不保证 JSON；拒绝非有限数、函数、循环引用与 undefined。
    const walk = (item: unknown): void => {
      if (item === null || typeof item === "string" || typeof item === "boolean") return;
      if (typeof item === "number" && Number.isFinite(item)) return;
      if (Array.isArray(item)) { item.forEach(walk); return; }
      if (item && typeof item === "object" && Object.getPrototypeOf(item) === Object.prototype) { Object.values(item).forEach(walk); return; }
      throw new Error("Provider options must be JSON values");
    }; walk(value);
  }
  return options;
}
/** 仅允许同协议的 continuation，跨协议调用不得悄悄丢弃上下文。 */
export function continuation(metadata: ModelProviderMetadata | undefined, protocol: ModelProviderMetadata["protocol"]): Record<string, any> | undefined {
  if (!metadata) return undefined;
  if (metadata.protocol !== protocol) throw new Error("Continuation belongs to a different upstream protocol");
  return record(metadata.value);
}
export function reject_parameters(input: AIChannelStreamInput, names: readonly (keyof AIChannelStreamInput["call"])[]): void {
  for (const name of names) if (input.call[name] !== undefined) throw new Error(`Unsupported model parameter: ${name}`);
}

/** 本地协议错误携带发生阶段；Channel 边界负责统一脱敏，不携带原始帧。 */
export function stream_error(code: "provider_error" | "transport_error", message: string, error_phase: ModelError["error_phase"] = "decode"): Error {
  return Object.assign(new Error(message), { model_error: { code, message, error_source: "channel", error_phase, retryable: code === "transport_error" } });
}
