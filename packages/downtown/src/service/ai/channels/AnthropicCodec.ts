/** Anthropic Messages 请求和 content block 状态机；保留 signed / redacted thinking 的续接原文。 */
import type { ModelContent, ModelFinishReason, ModelJsonValue, ModelUsage } from "@downcity/type";
import type { AIChannelStreamInput } from "../../../types/AI.js";
import type { AnthropicBlockState, EmitModelEvent, StandardAIStreamState, UpstreamSSEFrame } from "../../../types/StandardAIProtocol.js";
import { classify_upstream_model_error } from "../UpstreamModelError.js";
import { continuation, parse_frame, provider_options, record, reject_parameters, tool_input, tool_result } from "./Codec.js";

/** Messages 协议强制要求 max_tokens；仅在该边界补齐未配置调用的预算。 */
const ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS = 8192;

export function anthropic_request(input: AIChannelStreamInput): Record<string, unknown> {
  reject_parameters(input, ["presence_penalty", "frequency_penalty", "seed"]);
  const call = input.call;
  const max_output_tokens = call.max_output_tokens ?? ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS;
  if (!Number.isSafeInteger(max_output_tokens) || max_output_tokens <= 0) throw new Error("Anthropic Messages requires positive integer max_output_tokens");
  const options = provider_options(input, ["metadata", "service_tier", "eager_input_streaming"]);
  const { eager_input_streaming, ...body_options } = options;
  if (eager_input_streaming !== undefined && typeof eager_input_streaming !== "boolean") throw new Error("eager_input_streaming must be boolean");
  const system: Record<string, unknown>[] = []; const messages: Record<string, any>[] = [];
  for (const message of call.messages) {
    if (message.role === "system") {
      for (const part of message.content) { if (part.type !== "text") throw new Error("System requires text content"); system.push({ type: "text", text: part.text }); }
      continue;
    }
    const role = message.role === "assistant" ? "assistant" : "user";
    const content = message.content.map((part) => convert_content(part, message.role));
    const previous = messages.at(-1);
    if (previous?.role === role) previous.content.push(...content); else messages.push({ role, content });
  }
  const format = call.response_format;
  if (format?.type === "json") throw new Error("Anthropic requires json_schema rather than JSON mode");
  return { ...body_options, model: input.model.upstream_model, messages, max_tokens: max_output_tokens, stream: true,
    ...(system.length ? { system } : {}),
    ...(call.tools?.length ? { tools: call.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.input_schema, ...(eager_input_streaming ? { eager_input_streaming: true } : {}) })) } : {}),
    ...(call.tool_choice ? { tool_choice: call.tool_choice.type === "tool" ? { type: "tool", name: call.tool_choice.tool_name } : { type: call.tool_choice.type === "required" ? "any" : call.tool_choice.type } } : {}),
    ...(call.temperature !== undefined ? { temperature: call.temperature } : {}), ...(call.top_p !== undefined ? { top_p: call.top_p } : {}), ...(call.top_k !== undefined ? { top_k: call.top_k } : {}),
    ...(call.stop_sequences !== undefined ? { stop_sequences: call.stop_sequences } : {}),
    ...(input.reasoning ? { thinking: { type: "adaptive" } } : {}),
    ...(input.reasoning || format?.type === "json_schema" ? { output_config: { ...(input.reasoning ? { effort: input.reasoning.effort } : {}), ...(format?.type === "json_schema" ? { format: { type: "json_schema", schema: format.schema } } : {}) } } : {}),
  };
}
function convert_content(part: ModelContent, role: string): Record<string, unknown> {
  if (part.type === "text") return { type: "text", text: part.text };
  if (part.type === "reasoning" && role === "assistant") {
    const raw = continuation(part.provider_metadata, "anthropic_messages");
    if (raw) { if (!["thinking", "redacted_thinking"].includes(raw.type)) throw new Error("Invalid thinking continuation"); return raw; }
    if (!part.signature) throw new Error("Anthropic thinking requires a signature");
    return { type: "thinking", thinking: part.text, signature: part.signature };
  }
  if (part.type === "tool_call" && role === "assistant") {
    continuation(part.provider_metadata, "anthropic_messages"); return { type: "tool_use", id: part.tool_call_id, name: part.tool_name, input: part.input };
  }
  if (part.type === "tool_result" && role === "tool") return { type: "tool_result", tool_use_id: part.tool_call_id, content: tool_result(part.content), ...(part.outcome === "failed" ? { is_error: true } : {}) };
  if (part.type === "file" && role === "user") {
    const source = part.source.type === "url" ? { type: "url", url: part.source.url } : { type: "base64", media_type: part.media_type, data: part.source.data };
    if (["image/jpeg", "image/png", "image/gif", "image/webp"].includes(part.media_type)) return { type: "image", source };
    if (part.media_type === "application/pdf") return { type: "document", source, ...(part.filename ? { title: part.filename } : {}) };
  }
  throw new Error("Unsupported Anthropic message content or media type");
}

export function anthropic_state(emit: EmitModelEvent, api_key: string, request_id: string | undefined): StandardAIStreamState {
  const blocks = new Map<number, AnthropicBlockState>();
  let started = false; let stopped = false; let finish_reason: ModelFinishReason | undefined;
  let raw_usage: Record<string, any> = {};
  return {
    accept(frame: UpstreamSSEFrame): boolean {
      const event = parse_frame(frame.data); const type = event.type ?? frame.event;
      if (type === "ping") return false;
      if (type === "error") throw Object.assign(new Error("Anthropic upstream error"), { model_error: classify_upstream_model_error(record(event.error), undefined, request_id, api_key) });
      if (type === "message_start") {
        if (started) throw new Error("Duplicate message_start"); started = true; raw_usage = { ...record(event.message?.usage) }; return false;
      }
      if (!started) throw new Error("Event before message_start");
      if (type === "message_delta") {
        raw_usage = { ...raw_usage, ...record(event.usage) };
        if (event.delta?.stop_reason != null) {
          const reasons: Record<string, ModelFinishReason> = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", tool_use: "tool_call", refusal: "content_filter" };
          finish_reason = reasons[event.delta.stop_reason]; if (!finish_reason) throw new Error("Unsupported Anthropic stop reason");
        }
        return false;
      }
      if (type === "message_stop") { stopped = true; return true; }
      const index = event.index; const id = `block_${index}`;
      if (!Number.isSafeInteger(index) || index < 0) throw new Error("Invalid Anthropic content index");
      if (type === "content_block_start") {
        if (blocks.has(index) || blocks.size >= 256 || finish_reason) throw new Error("Invalid block start");
        const raw = record(event.content_block); const block: AnthropicBlockState = { raw, text: "", signature: "", done: false }; blocks.set(index, block);
        if (raw.type === "text") { emit({ type: "text_start", content_id: id }); if (raw.text) { block.text = raw.text; emit({ type: "text_delta", content_id: id, delta: raw.text }); } }
        else if (raw.type === "thinking" || raw.type === "redacted_thinking") {
          emit({ type: "reasoning_start", content_id: id }); if (raw.thinking) { block.text = raw.thinking; emit({ type: "reasoning_delta", content_id: id, delta: raw.thinking }); } block.signature = raw.signature ?? "";
        } else if (raw.type === "tool_use") emit({ type: "tool_call_start", content_id: id, tool_call_id: raw.id, tool_name: raw.name });
        else throw new Error("Unsupported Anthropic content block");
        return false;
      }
      const block = blocks.get(index); if (!block || block.done) throw new Error("Invalid content block lifecycle");
      if (type === "content_block_delta") {
        const delta = record(event.delta);
        if (delta.type === "text_delta" && block.raw.type === "text" && typeof delta.text === "string") { block.text += delta.text; emit({ type: "text_delta", content_id: id, delta: delta.text }); }
        else if (delta.type === "thinking_delta" && block.raw.type === "thinking" && typeof delta.thinking === "string") { block.text += delta.thinking; emit({ type: "reasoning_delta", content_id: id, delta: delta.thinking }); }
        else if (delta.type === "signature_delta" && block.raw.type === "thinking" && typeof delta.signature === "string") block.signature += delta.signature;
        else if (delta.type === "input_json_delta" && block.raw.type === "tool_use" && typeof delta.partial_json === "string") { block.text += delta.partial_json; emit({ type: "tool_call_delta", content_id: id, input_delta: delta.partial_json }); }
        else throw new Error("Unsupported Anthropic content delta");
        if (block.text.length > 1024 * 1024 || block.signature.length > 1024 * 1024) throw new Error("Anthropic block exceeds size limit");
      } else if (type === "content_block_stop") {
        if (block.raw.type === "text") emit({ type: "text_finish", content_id: id });
        else if (block.raw.type === "tool_use") emit({ type: "tool_call_finish", content_id: id, ...tool_input(block.text || JSON.stringify(block.raw.input)), provider_metadata: { protocol: "anthropic_messages", value: { type: "tool_use", id: block.raw.id, name: block.raw.name } } });
        else {
          if (block.raw.type === "thinking" && !block.signature) throw new Error("Unsigned Anthropic thinking");
          const raw = block.raw.type === "thinking" ? { ...block.raw, thinking: block.text, signature: block.signature } : block.raw;
          emit({ type: "reasoning_finish", content_id: id, ...(block.signature ? { signature: block.signature } : {}), provider_metadata: { protocol: "anthropic_messages", value: raw as ModelJsonValue } });
        }
        block.done = true;
      } else throw new Error("Unsupported Anthropic event");
      return false;
    },
    finish() {
      if (!stopped || !finish_reason || [...blocks.values()].some((block) => !block.done)) throw new Error("Anthropic stream ended prematurely");
      const usage = anthropic_usage(raw_usage); if (usage) emit({ type: "model_usage", usage });
      emit({ type: "model_finish", finish_reason });
    },
  };
}
/** Anthropic input_tokens 不含缓存，先合并累计快照再统一计算；思考 token 属于输出子集，不重复计入总量。 */
function anthropic_usage(raw: Record<string, any>): ModelUsage | undefined {
  const usage: ModelUsage = {};
  for (const key of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) if (raw[key] != null && (!Number.isSafeInteger(raw[key]) || raw[key] < 0)) throw new Error("Invalid Anthropic usage");
  if (raw.input_tokens != null) usage.input_tokens = raw.input_tokens + (raw.cache_read_input_tokens ?? 0) + (raw.cache_creation_input_tokens ?? 0);
  if (raw.output_tokens != null) usage.output_tokens = raw.output_tokens;
  if (raw.cache_read_input_tokens != null) usage.cached_input_tokens = raw.cache_read_input_tokens;
  if (raw.cache_creation_input_tokens != null) usage.cache_write_tokens = raw.cache_creation_input_tokens;
  const thinking_tokens = record(raw.output_tokens_details).thinking_tokens;
  if (thinking_tokens != null) {
    if (!Number.isSafeInteger(thinking_tokens) || thinking_tokens < 0
      || usage.output_tokens !== undefined && thinking_tokens > usage.output_tokens) throw new Error("Invalid Anthropic reasoning usage");
    usage.reasoning_tokens = thinking_tokens;
  }
  if (usage.input_tokens !== undefined && usage.output_tokens !== undefined) usage.total_tokens = usage.input_tokens + usage.output_tokens;
  return Object.keys(usage).length ? usage : undefined;
}
