/** Responses 的显式输入 item 与输出状态机；opaque reasoning item 原样保存供无状态续接。 */
import type { ModelContent, ModelJsonValue, ModelUsage } from "@downcity/type";
import type { AIChannelStreamInput } from "../../../types/AI.js";
import type { ResponsesItemState, EmitModelEvent, StandardAIStreamState, UpstreamSSEFrame } from "../../../types/StandardAIProtocol.js";
import { classify_upstream_model_error } from "../UpstreamModelError.js";
import { continuation, parse_frame, provider_options, record, reject_parameters, tool_input, tool_result, usage_from } from "./Codec.js";

export function responses_request(input: AIChannelStreamInput): Record<string, unknown> {
  reject_parameters(input, ["top_k", "presence_penalty", "frequency_penalty", "stop_sequences", "seed"]);
  const call = input.call;
  const items: Record<string, unknown>[] = [];
  for (const message of call.messages) {
    if (message.role === "assistant") for (const part of message.content) {
      if (part.type === "reasoning") {
        const raw = continuation(part.provider_metadata, "openai_responses");
        if (!raw || raw.type !== "reasoning" || typeof raw.id !== "string") throw new Error("Responses reasoning requires its original continuation item");
        items.push(raw);
      } else if (part.type === "tool_call") {
        const raw = continuation(part.provider_metadata, "openai_responses");
        items.push({ ...(raw?.id ? { id: raw.id } : {}), type: "function_call", call_id: part.tool_call_id, name: part.tool_name, arguments: raw && typeof raw.arguments === "string" && JSON.stringify(JSON.parse(raw.arguments)) === JSON.stringify(part.input) ? raw.arguments : JSON.stringify(part.input), ...(raw?.status ? { status: raw.status } : {}) });
      } else if (part.type === "text") items.push({ role: "assistant", content: [{ type: "output_text", text: part.text }] });
      else throw new Error("Unsupported assistant content");
    } else if (message.role === "tool") for (const part of message.content) {
      if (part.type !== "tool_result") throw new Error("Invalid tool result content");
      items.push({ type: "function_call_output", call_id: part.tool_call_id, output: tool_result(part.content) });
    } else items.push({ role: message.role, content: message.content.map((part) => convert_content(part, message.role === "system")) });
  }
  const format = call.response_format;
  return { ...provider_options(input, ["parallel_tool_calls", "service_tier", "metadata", "truncation", "safety_identifier", "prompt_cache_key", "prompt_cache_retention"]),
    model: input.model.upstream_model, input: items, stream: true, store: false, include: ["reasoning.encrypted_content"],
    ...(call.tools?.length ? { tools: call.tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.input_schema, strict: false })) } : {}),
    ...(call.tool_choice ? { tool_choice: call.tool_choice.type === "tool" ? { type: "function", name: call.tool_choice.tool_name } : call.tool_choice.type } : {}),
    ...(call.max_output_tokens !== undefined ? { max_output_tokens: call.max_output_tokens } : {}),
    ...(call.temperature !== undefined ? { temperature: call.temperature } : {}), ...(call.top_p !== undefined ? { top_p: call.top_p } : {}),
    ...(input.reasoning ? { reasoning: { effort: input.reasoning.effort, summary: "auto" } } : {}),
    ...(format ? { text: { format: format.type === "text" ? { type: "text" } : format.type === "json" ? { type: "json_object" } : { type: "json_schema", name: format.name, schema: format.schema, strict: true, ...(format.description ? { description: format.description } : {}) } } } : {}),
  };
}
function convert_content(part: ModelContent, system: boolean): Record<string, unknown> {
  if (part.type === "text") return { type: "input_text", text: part.text };
  if (system || part.type !== "file") throw new Error("Unsupported Responses input content");
  const url = part.source.type === "url" ? part.source.url : `data:${part.media_type};base64,${part.source.data}`;
  if (part.media_type.startsWith("image/")) return { type: "input_image", image_url: url };
  if (part.media_type === "application/pdf") return { type: "input_file", ...(part.source.type === "url" ? { file_url: url } : { file_data: url, filename: part.filename ?? "document.pdf" }) };
  throw new Error("Responses supports images and PDF input only");
}

/** 每个 output item 各自结束；completed 为唯一成功终态，incomplete/failed 均返回错误。 */
export function responses_state(emit: EmitModelEvent, api_key: string, request_id: string | undefined): StandardAIStreamState {
  const items = new Map<number, ResponsesItemState>();
  let completed = false; let has_tools = false; let usage: ModelUsage | undefined;
  const metadata = (raw: Record<string, any>) => ({ protocol: "openai_responses" as const, value: raw as ModelJsonValue });
  return {
    accept(frame: UpstreamSSEFrame): boolean {
      const event = parse_frame(frame.data); const type = event.type ?? frame.event;
      if (type === "error" || type === "response.failed") throw Object.assign(new Error("Responses upstream error"), { model_error: classify_upstream_model_error(record(event.error ?? event.response?.error ?? event), undefined, request_id, api_key) });
      if (type === "response.incomplete") { const partial = usage_from(event.response?.usage); if (partial) emit({ type: "model_usage", usage: partial }); throw Object.assign(new Error("Responses incomplete"), { model_error: { code: "provider_error", message: "Upstream Responses generation is incomplete", retryable: false } }); }
      if (type === "response.completed") {
        if (event.response?.status !== "completed" || [...items.values()].some((item) => !item.done)) throw new Error("Responses completed with unfinished items");
        if (event.response.output !== undefined && (!Array.isArray(event.response.output) || event.response.output.length !== items.size
          || event.response.output.some((raw: Record<string, any>, index: number) => raw.id !== items.get(index)?.raw.id || raw.type !== items.get(index)?.raw.type))) throw new Error("Completed output differs from streamed items");
        usage = usage_from(event.response?.usage); completed = true; return true;
      }
      if (type === "response.output_item.added") {
        const raw = record(event.item); const index = event.output_index;
        if (!Number.isSafeInteger(index) || index < 0 || items.size >= 128 || items.has(index)) throw new Error("Invalid output index");
        if (!["message", "function_call", "reasoning"].includes(raw.type)) throw new Error("Unsupported Responses output item");
        items.set(index, { raw, text: "", done: false, parts: new Map(), summary: new Map() });
        if (raw.type === "message" && raw.role !== "assistant") throw new Error("Invalid Responses output role");
        if (raw.type === "function_call") { has_tools = true; emit({ type: "tool_call_start", content_id: `item_${index}`, tool_call_id: raw.call_id, tool_name: raw.name }); }
        if (raw.type === "reasoning") emit({ type: "reasoning_start", content_id: `item_${index}` });
        return false;
      }
      if (["response.created", "response.in_progress", "response.queued"].includes(type)) return false;
      const item = items.get(event.output_index);
      if (!item || item.done) throw new Error("Event references missing or completed Responses item");
      const id = `item_${event.output_index}`;
      if (type === "response.content_part.added") {
        if (item.raw.type !== "message" || event.part?.type !== "output_text" || item.parts.has(event.content_index) || item.parts.size >= 256 || !Number.isSafeInteger(event.content_index) || event.content_index < 0) throw new Error("Unsupported Responses content part");
        item.parts.set(event.content_index, "");
        // 只信任输出消息开始时的显式阶段；不从正文、工具列表或结束原因推断。
        const final_answer = item.raw.role === "assistant" && Object.hasOwn(item.raw, "phase") && item.raw.phase === "final_answer";
        emit({ type: "text_start", content_id: `${id}_${event.content_index}`, ...(final_answer ? { phase: "final_answer" as const } : {}) });
      } else if (type === "response.output_text.delta") {
        if (!item.parts.has(event.content_index) || typeof event.delta !== "string") throw new Error("Text delta without content start");
        item.parts.set(event.content_index, item.parts.get(event.content_index)! + event.delta); emit({ type: "text_delta", content_id: `${id}_${event.content_index}`, delta: event.delta });
      } else if (type === "response.function_call_arguments.delta") {
        if (item.raw.type !== "function_call" || typeof event.delta !== "string") throw new Error("Invalid function delta");
        item.text += event.delta; if (item.text.length > 1024 * 1024) throw new Error("Tool input exceeds size limit"); emit({ type: "tool_call_delta", content_id: id, input_delta: event.delta });
      } else if (type === "response.reasoning_summary_part.added") {
        if (item.raw.type !== "reasoning" || event.part?.type !== "summary_text" || !Number.isSafeInteger(event.summary_index) || event.summary_index < 0 || item.summary.has(event.summary_index) || item.summary.size >= 256) throw new Error("Unsupported reasoning summary part"); item.summary.set(event.summary_index, "");
      } else if (type === "response.reasoning_summary_text.delta") {
        if (!item.summary.has(event.summary_index) || typeof event.delta !== "string") throw new Error("Invalid reasoning summary delta");
        item.summary.set(event.summary_index, item.summary.get(event.summary_index)! + event.delta); emit({ type: "reasoning_delta", content_id: id, delta: event.delta });
      } else if (type === "response.output_item.done") {
        const raw = record(event.item); if (raw.id !== item.raw.id || raw.type !== item.raw.type || raw.type === "function_call" && (raw.call_id !== item.raw.call_id || raw.name !== item.raw.name)) throw new Error("Responses item identity changed");
        if (raw.type === "function_call") {
          if (raw.arguments !== item.text) throw new Error("Function arguments differ from streamed input");
          emit({ type: "tool_call_finish", content_id: id, ...tool_input(item.text), provider_metadata: metadata(raw) });
        } else if (raw.type === "reasoning") {
          if (typeof raw.encrypted_content !== "string" || !raw.encrypted_content) throw new Error("Stateless reasoning requires encrypted continuation");
          if (raw.summary?.map((part: Record<string, any>) => part.text).join("") !== [...item.summary.values()].join("")) throw new Error("Reasoning summary differs from stream");
          emit({ type: "reasoning_finish", content_id: id, provider_metadata: metadata(raw) });
        } else {
          for (const [index, text] of item.parts) {
            if (raw.content?.[index]?.text !== text) throw new Error("Output text differs from stream");
            emit({ type: "text_finish", content_id: `${id}_${index}` });
          }
        }
        item.done = true;
      } else if (!["response.output_text.done", "response.content_part.done", "response.function_call_arguments.done", "response.reasoning_summary_text.done", "response.reasoning_summary_part.done"].includes(type)) throw new Error("Unsupported Responses event");
      return false;
    },
    finish() { if (!completed) throw new Error("Responses stream ended without completion"); if (usage) emit({ type: "model_usage", usage }); emit({ type: "model_finish", finish_reason: has_tools ? "tool_call" : "stop" }); },
  };
}
