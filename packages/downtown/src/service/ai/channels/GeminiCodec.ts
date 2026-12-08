/**
 * Gemini SSE 响应状态机；HTTP EOF 是传输边界，finishReason/blockReason 是语义边界。
 * 无索引的 REST parts 不作跨帧合并：每个 text/空 text/签名 part 独立原样保存。
 * 签名单独晚到时保留其位置，不能绑定到下一函数或把已签 part 与相邻文本合并。
 * 函数 args 仅接受 REST 完整对象，不猜测网关私有 partialArgs/字符串/重复 ID 增量。
 */
import type { ModelCall, ModelFinishReason, ModelJsonValue, ModelUsage } from "@downcity/type";
import type { EmitModelEvent, StandardAIStreamState } from "../../../types/StandardAIProtocol.js";
import type { GeminiPart, GeminiToolState } from "../../../types/GeminiProtocol.js";
import { classify_upstream_model_error } from "../UpstreamModelError.js";
import { parse_frame, stream_error } from "./Codec.js";
import { gemini_object, gemini_part, gemini_usage } from "./GeminiValues.js";

const finish_reasons: Record<string, ModelFinishReason> = {
  STOP: "stop", MAX_TOKENS: "length", SAFETY: "content_filter", RECITATION: "content_filter", BLOCKLIST: "content_filter",
  PROHIBITED_CONTENT: "content_filter", SPII: "content_filter", IMAGE_SAFETY: "content_filter",
};
const block_reasons = new Set(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"]);

/** 创建一次响应独占的解码状态；内部工具 ID 跨调用唯一。 */
export function gemini_state(emit: EmitModelEvent, api_key: string, request_id: string | undefined, call: ModelCall): StandardAIStreamState {
  const parts: GeminiPart[] = [];
  const tools: GeminiToolState[] = [];
  const upstream_ids = new Set<string>();
  const allowed_tools = new Set(call.tools?.map(tool => tool.name) ?? []);
  const nonce = crypto.randomUUID();
  let finish_reason: ModelFinishReason | undefined;
  let usage: ModelUsage | undefined;
  let raw_size = 0;
  let text_open = false;
  let thoughts_open = false;
  let envelope_open = false;
  let finished = false;
  return {
    accept(frame) {
      if (finished) throw new Error("Gemini event after stream finish");
      const event = parse_frame(frame.data);
      if (event.error !== undefined) {
        const detail = gemini_object(event.error);
        // Google RPC 的数值 code 就是 HTTP 错误码；沿用公共分类和脱敏边界。
        const status_code = Number.isInteger(detail.code) && detail.code >= 400 && detail.code <= 599 ? detail.code : undefined;
        throw Object.assign(new Error("Gemini upstream error"), { model_error: classify_upstream_model_error(detail, status_code, request_id, api_key) });
      }
      // responseId/modelVersion/createTime 是合法元数据；未知顶层字段不得成为内容旁路。
      if (Object.keys(event).some(key => !["candidates", "usageMetadata", "promptFeedback", "modelVersion", "responseId", "createTime"].includes(key))) throw new Error("Unsupported Gemini response field");
      if (event.candidates !== undefined && !Array.isArray(event.candidates)) throw new Error("Invalid Gemini candidates");
      const candidates = event.candidates ?? [];
      if (candidates.length > 1) throw new Error("Gemini supports one candidate per call");
      if (finish_reason && event.promptFeedback !== undefined) throw new Error("Gemini prompt feedback after terminal reason");
      const feedback = event.promptFeedback === undefined ? undefined : gemini_object(event.promptFeedback);
      const blocked = feedback?.blockReason !== undefined && feedback.blockReason !== "BLOCK_REASON_UNSPECIFIED";
      if (blocked) {
        if (finish_reason || parts.length || candidates.length || !block_reasons.has(feedback.blockReason)) throw new Error("Invalid Gemini prompt block");
        finish_reason = "content_filter";
      }
      if (candidates.length) {
        if (finish_reason) throw new Error("Gemini candidate after terminal reason");
        const candidate = gemini_object(candidates[0]);
        if (candidate.index !== undefined && candidate.index !== 0) throw new Error("Invalid Gemini candidate index");
        if (Object.keys(candidate).some(key => !["index", "content", "finishReason", "finishMessage", "safetyRatings", "citationMetadata", "tokenCount", "avgLogprobs", "logprobsResult", "groundingMetadata", "urlContextMetadata"].includes(key))) throw new Error("Unsupported Gemini candidate field");
        if (candidate.groundingMetadata !== undefined || candidate.urlContextMetadata !== undefined) throw new Error("Gemini built-in tool output is not supported");
        if (candidate.content !== undefined) {
          const content = gemini_object(candidate.content);
          if (content.role !== undefined && content.role !== "model" || Object.keys(content).some(key => !["role", "parts"].includes(key))) throw new Error("Invalid Gemini candidate content");
          if (content.parts !== undefined && !Array.isArray(content.parts)) throw new Error("Invalid Gemini content parts");
          for (const value of content.parts ?? []) accept_part(gemini_part(value));
        }
        if (candidate.finishReason !== undefined) {
          if (typeof candidate.finishReason !== "string" || !Object.hasOwn(finish_reasons, candidate.finishReason)) throw new Error("Unsupported Gemini finish reason");
          finish_reason = finish_reasons[candidate.finishReason];
          if (finish_reason === "stop" && tools.length) finish_reason = "tool_call";
        }
      }
      if (event.usageMetadata !== undefined) usage = gemini_usage(event.usageMetadata);
      if (!candidates.length && !blocked && event.usageMetadata === undefined) throw new Error("Gemini frame has no candidate, block or usage");
      // 不在 finishReason 处停止读取；只允许 usage/静态响应元数据尾帧，并验证正常 EOF。
      return false;
    },
    finish() {
      if (finished) throw new Error("Duplicate Gemini stream finish");
      if (!finish_reason) throw stream_error("transport_error", "Gemini stream ended without a terminal reason", "read");
      finished = true;
      if (text_open) emit({ type: "text_finish", content_id: "gemini_text" });
      if (thoughts_open) emit({ type: "reasoning_finish", content_id: "gemini_thoughts" });
      if (envelope_open) emit({ type: "reasoning_finish", content_id: "gemini_envelope", provider_metadata: { protocol: "google_gemini",
        value: { kind: "gemini_parts", parts, calls: tools.map(tool => ({ part_index: tool.part_index, tool_call_id: tool.tool_call_id })) } as unknown as ModelJsonValue } });
      for (const tool of tools) emit({ type: "tool_call_finish", content_id: tool.content_id,
        input: tool.call.args ?? {},
        ...(finish_reason !== "tool_call" ? { input_error: "Gemini tool call was not completed with STOP" } : {}),
        provider_metadata: { protocol: "google_gemini", value: { kind: "gemini_tool", part: parts[tool.part_index] } as unknown as ModelJsonValue } });
      if (usage && Object.keys(usage).length) emit({ type: "model_usage", usage });
      emit({ type: "model_finish", finish_reason });
    },
  };

  /** 增量只用于展示；原始 part 数组独立保存签名位置与函数参数，不从展示内容反推。 */
  function accept_part(part: GeminiPart): void {
    raw_size += JSON.stringify(part).length;
    if (raw_size > 1024 * 1024) throw new Error("Gemini continuation exceeds limit");
    const part_index = parts.length;
    parts.push(part);
    if (!envelope_open) { envelope_open = true; emit({ type: "reasoning_start", content_id: "gemini_envelope" }); }
    if (part.text) {
      if (part.thought) {
        if (!thoughts_open) { thoughts_open = true; emit({ type: "reasoning_start", content_id: "gemini_thoughts" }); }
        emit({ type: "reasoning_delta", content_id: "gemini_thoughts", delta: part.text });
      } else {
        if (!text_open) { text_open = true; emit({ type: "text_start", content_id: "gemini_text" }); }
        emit({ type: "text_delta", content_id: "gemini_text", delta: part.text });
      }
    }
    if (part.functionCall) {
      const native = part.functionCall;
      if (!allowed_tools.has(native.name)) throw new Error("Gemini returned an undeclared tool");
      if (native.id && upstream_ids.has(native.id)) throw new Error("Repeated Gemini function ID; argument fragments are not supported");
      if (native.id) upstream_ids.add(native.id);
      if (tools.length >= 256) throw new Error("Gemini tool limit exceeded");
      const tool: GeminiToolState = { content_id: `gemini_tool_${tools.length}`, tool_call_id: `gemini_${nonce}_${tools.length}`, part_index, call: native };
      tools.push(tool);
      emit({ type: "tool_call_start", content_id: tool.content_id, tool_call_id: tool.tool_call_id, tool_name: native.name });
      emit({ type: "tool_call_delta", content_id: tool.content_id, input_delta: JSON.stringify(native.args ?? {}) });
    }
  }
}
