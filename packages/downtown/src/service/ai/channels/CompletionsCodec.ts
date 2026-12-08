/** Chat Completions 的请求转换与单次 SSE 状态机；工具按上游 index 独立累计。 */
import type { ModelContent, ModelFinishReason, ModelMessage, ModelUsage } from "@downcity/type";
import type { AIChannelStreamInput } from "../../../types/AI.js";
import type { CompletionsToolState, EmitModelEvent, StandardAIStreamState, UpstreamSSEFrame } from "../../../types/StandardAIProtocol.js";
import { classify_upstream_model_error } from "../UpstreamModelError.js";
import { continuation, parse_frame, provider_options, record, reject_parameters, tool_input, tool_result, usage_from, stream_error } from "./Codec.js";

/** 标准调用参数优先于受控服务端选项。 */
export function completions_request(input: AIChannelStreamInput): Record<string, unknown> {
  reject_parameters(input, ["top_k"]);
  const call = input.call;
  const format = call.response_format;
  return {
    ...provider_options(input, ["parallel_tool_calls", "user", "service_tier", "store", "metadata", "logprobs", "top_logprobs"]),
    model: input.model.upstream_model, messages: call.messages.flatMap(convert_message), stream: true, stream_options: { include_usage: true },
    ...(call.tools?.length ? { tools: call.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.input_schema } })) } : {}),
    ...(call.tool_choice ? { tool_choice: call.tool_choice.type === "tool" ? { type: "function", function: { name: call.tool_choice.tool_name } } : call.tool_choice.type } : {}),
    ...(call.max_output_tokens !== undefined ? { max_completion_tokens: call.max_output_tokens } : {}),
    ...(call.temperature !== undefined ? { temperature: call.temperature } : {}), ...(call.top_p !== undefined ? { top_p: call.top_p } : {}),
    ...(call.presence_penalty !== undefined ? { presence_penalty: call.presence_penalty } : {}), ...(call.frequency_penalty !== undefined ? { frequency_penalty: call.frequency_penalty } : {}),
    ...(call.stop_sequences !== undefined ? { stop: call.stop_sequences } : {}), ...(call.seed !== undefined ? { seed: call.seed } : {}),
    ...(input.reasoning ? { reasoning_effort: input.reasoning.effort } : {}),
    ...(format ? { response_format: format.type === "text" ? { type: "text" } : format.type === "json" ? { type: "json_object" } : { type: "json_schema", json_schema: { name: format.name, schema: format.schema, ...(format.description ? { description: format.description } : {}), strict: true } } } : {}),
  };
}

function convert_message(message: ModelMessage): Record<string, unknown>[] {
  if (message.role === "tool") return message.content.map((part) => {
    if (part.type !== "tool_result") throw new Error("Invalid tool message content");
    return { role: "tool", tool_call_id: part.tool_call_id, content: tool_result(part.content) };
  });
  if (message.role === "assistant") {
    let text = ""; let reasoning = ""; const tool_calls: Record<string, unknown>[] = [];
    for (const part of message.content) {
      if (part.type === "text") text += part.text;
      else if (part.type === "reasoning") {
        if (part.signature || part.provider_metadata) throw new Error("Chat Completions cannot replay signed or opaque reasoning");
        reasoning += part.text;
      } else if (part.type === "tool_call") {
        continuation(part.provider_metadata, "openai_chat_completions");
        tool_calls.push({ id: part.tool_call_id, type: "function", function: { name: part.tool_name, arguments: JSON.stringify(part.input) } });
      } else throw new Error("Unsupported assistant content");
    }
    return [{ role: "assistant", content: text || null, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(tool_calls.length ? { tool_calls } : {}) }];
  }
  if (message.role === "system") {
    if (message.content.some((part) => part.type !== "text")) throw new Error("System messages require text");
    return [{ role: "system", content: message.content.map((part) => part.type === "text" ? part.text : "").join("\n") }];
  }
  return [{ role: "user", content: message.content.map(convert_user_content) }];
}

function convert_user_content(part: ModelContent): Record<string, unknown> {
  if (part.type === "text") return { type: "text", text: part.text };
  if (part.type !== "file") throw new Error("Unsupported user content");
  const url = part.source.type === "url" ? part.source.url : `data:${part.media_type};base64,${part.source.data}`;
  if (part.media_type.startsWith("image/")) return { type: "image_url", image_url: { url } };
  if (part.media_type === "application/pdf" && part.source.type === "base64") return { type: "file", file: { file_data: url, ...(part.filename ? { filename: part.filename } : {}) } };
  throw new Error("Chat Completions supports images and inline PDF files only");
}

function read_reasoning_delta(delta: Record<string, unknown>): string {
  const direct = delta.reasoning_content ?? delta.reasoning;
  if (typeof direct === "string" && direct) return direct;
  if (!Array.isArray(delta.reasoning_details)) return "";
  let text = "";
  for (const item of delta.reasoning_details) {
    const entry = record(item);
    if (typeof entry.text === "string" && entry.text) text += entry.text;
    else if (typeof entry.summary === "string" && entry.summary) text += entry.summary;
  }
  return text;
}

/**
 * finish_reason 与 DONE 均必须存在；usage 是可选的累计快照。
 * 工具名称在开始前累计分片，开始后固定身份；协议拒绝使用预定义错误保留诊断原因。
 */
export function completions_state(emit: EmitModelEvent, api_key: string, request_id: string | undefined, tool_names: readonly string[] = []): StandardAIStreamState {
  let text_started = false; let reasoning_started = false; let done = false;
  let finish_reason: ModelFinishReason | undefined; let usage: ModelUsage | undefined;
  const tools = new Map<number, CompletionsToolState>();
  return {
    accept(frame: UpstreamSSEFrame): boolean {
      if (frame.data === "[DONE]") { done = true; return true; }
      const value = parse_frame(frame.data);
      if (value.error) { const detail = record(value.error); const status = detail.status_code ?? detail.status; throw Object.assign(new Error("Upstream model error"), { model_error: classify_upstream_model_error(detail, Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined, request_id, api_key) }); }
      usage = usage_from(value.usage, true) ?? usage;
      if (value.choices?.length > 1) throw stream_error("provider_error", "Multiple choices are not supported");
      const choice = record(value.choices?.[0]); const delta = record(choice.delta);
      if (choice.index !== undefined && choice.index !== 0) throw stream_error("provider_error", "Invalid choice index");
      if (delta.refusal || delta.audio || delta.function_call) throw stream_error("provider_error", "Unsupported Chat Completions output");
      const reasoning = read_reasoning_delta(delta);
      const has_output = Boolean(reasoning || (typeof delta.content === "string" && delta.content) || (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0));
      if (finish_reason && has_output) throw stream_error("provider_error", "Content after finish reason");
      if (typeof reasoning === "string" && reasoning) {
        if (!reasoning_started) { reasoning_started = true; emit({ type: "reasoning_start", content_id: "reasoning" }); }
        emit({ type: "reasoning_delta", content_id: "reasoning", delta: reasoning });
      }
      if (typeof delta.content === "string" && delta.content) {
        if (!text_started) { text_started = true; emit({ type: "text_start", content_id: "text" }); }
        emit({ type: "text_delta", content_id: "text", delta: delta.content });
      }
      for (const item of delta.tool_calls ?? []) {
        if (tools.size >= 128 && !tools.has(item.index)) throw stream_error("provider_error", "Too many tool calls");
        if (!Number.isSafeInteger(item.index) || item.index < 0 || item.type && item.type !== "function") throw stream_error("provider_error", "Invalid tool call index or kind");
        const fn = record(item.function); let tool = tools.get(item.index);
        if (!tool) { tool = { id: item.id ?? "", name: "", text: "", deltas: [], started: false }; tools.set(item.index, tool); }
        if (item.id && tool.id && item.id !== tool.id) throw stream_error("provider_error", "Tool call identity changed");
        tool.id ||= item.id ?? "";
        // 后续参数分片允许空名称或重申固定名称；非空的新名称会改变已发布的工具身份。
        if (typeof fn.name === "string" && fn.name) {
          if (!tool.started) tool.name += fn.name;
          else if (fn.name !== tool.name) throw stream_error("provider_error", "Tool name changed after start");
        }
        if (typeof fn.arguments === "string") { tool.text += fn.arguments; if (fn.arguments) tool.deltas.push(fn.arguments); }
        if (tool.text.length > 1024 * 1024 || tool.name.length > 1024 || tool.deltas.length > 4096) throw stream_error("provider_error", "Tool call exceeds size limit");
      }
      // 工具以首次出现顺序发布；前一工具名仍在分片时，后续已就绪工具也先缓冲。
      for (const [index, tool] of tools) {
        if (!tool.started) {
          if (!tool.id || !tool_names.includes(tool.name) || tool_names.some((name) => name !== tool.name && name.startsWith(tool.name))) break;
          tool.started = true;
          emit({ type: "tool_call_start", content_id: `tool_${index}`, tool_call_id: tool.id, tool_name: tool.name });
        }
        for (const input_delta of tool.deltas) emit({ type: "tool_call_delta", content_id: `tool_${index}`, input_delta });
        tool.deltas.length = 0;
      }
      if (choice.finish_reason != null) {
        const reasons: Record<string, ModelFinishReason> = { stop: "stop", length: "length", tool_calls: "tool_call", content_filter: "content_filter" };
        finish_reason = reasons[choice.finish_reason]; if (!finish_reason) throw stream_error("provider_error", "Unsupported finish reason");
      }
      return false;
    },
    finish() {
      if (!done || !finish_reason) throw stream_error("transport_error", "Model provider stream ended without a finish reason or DONE");
      if (reasoning_started) emit({ type: "reasoning_finish", content_id: "reasoning" });
      if (text_started) emit({ type: "text_finish", content_id: "text" });
      for (const [index, tool] of tools) {
        if (!tool.id || !tool.name) throw stream_error("provider_error", "Incomplete tool identity");
        if (!tool.started) emit({ type: "tool_call_start", content_id: `tool_${index}`, tool_call_id: tool.id, tool_name: tool.name });
        for (const delta of tool.deltas) emit({ type: "tool_call_delta", content_id: `tool_${index}`, input_delta: delta });
        emit({ type: "tool_call_finish", content_id: `tool_${index}`, ...tool_input(tool.text) });
      }
      if (usage) emit({ type: "model_usage", usage });
      emit({ type: "model_finish", finish_reason });
    },
  };
}
