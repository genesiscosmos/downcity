/** Gemini 请求编码；原生 parts envelope 是续接唯一事实源，展示文本不能覆盖签名边界。 */
import type { ModelContent } from "@downcity/type";
import type { GeminiPart, GeminiTurn, GeminiToolIdentity } from "../../../types/GeminiProtocol.js";
import type { AIChannelStreamInput } from "../../../types/AI.js";
import { continuation, provider_options } from "./Codec.js";
import { gemini_object, gemini_part, gemini_schema, gemini_tool_schema } from "./GeminiValues.js";

/** 编码统一调用，不猜测模型名、版本能力或隐式降级 schema。 */
export function gemini_request(input: AIChannelStreamInput): Record<string, unknown> {
  const options = provider_options(input, ["thinking_config"]);
  const generation_config: Record<string, unknown> = {};
  const call = input.call;
  const fields = { max_output_tokens: "maxOutputTokens", temperature: "temperature", top_p: "topP", top_k: "topK", stop_sequences: "stopSequences",
    seed: "seed", presence_penalty: "presencePenalty", frequency_penalty: "frequencyPenalty" } as const;
  for (const [source, target] of Object.entries(fields)) {
    const value = call[source as keyof typeof fields];
    if (value !== undefined) generation_config[target] = value;
  }
  if (options.thinking_config !== undefined || input.reasoning) {
    const explicit = options.thinking_config === undefined ? {} : gemini_object(options.thinking_config);
    if (Object.keys(explicit).some(key => !["thinkingLevel", "thinkingBudget", "includeThoughts"].includes(key))) throw new Error("Unsupported Gemini thinking configuration");
    const config: Record<string, any> = { includeThoughts: true, ...explicit };
    if (config.thinkingLevel !== undefined && config.thinkingBudget !== undefined) throw new Error("Gemini thinkingLevel and thinkingBudget are mutually exclusive");
    if (config.thinkingBudget !== undefined && (!Number.isSafeInteger(config.thinkingBudget) || config.thinkingBudget < -1 || config.thinkingBudget > 2147483647)) throw new Error("Invalid Gemini thinkingBudget");
    if (config.thinkingLevel === undefined && config.thinkingBudget === undefined && input.reasoning) config.thinkingLevel = input.reasoning.effort;
    if (config.thinkingLevel !== undefined && !["minimal", "low", "medium", "high", "xhigh"].includes(config.thinkingLevel)) throw new Error("Unsupported Gemini thinkingLevel; configure thinking_config explicitly");
    if (typeof config.includeThoughts !== "boolean") throw new Error("Gemini includeThoughts must be boolean");
    generation_config.thinkingConfig = config;
  }
  if (call.response_format?.type === "json" || call.response_format?.type === "json_schema") {
    generation_config.responseMimeType = "application/json";
    if (call.response_format.type === "json_schema") generation_config.responseJsonSchema = gemini_schema(call.response_format.schema);
  }
  const system: Record<string, unknown>[] = [];
  const contents: GeminiTurn[] = [];
  const tool_ids = new Map<string, GeminiToolIdentity>();
  for (const message of call.messages) {
    if (message.role === "system") {
      for (const part of message.content) {
        if (part.type !== "text") throw new Error("Gemini system instructions require text");
        system.push({ text: part.text });
      }
      continue;
    }
    let parts: Record<string, unknown>[];
    if (message.role === "assistant") parts = assistant_parts(message.content, tool_ids);
    else parts = message.content.map(part => {
      if (part.type === "text" && message.role === "user") return { text: part.text };
      if (part.type === "file" && message.role === "user") {
        if (!/^(?:image|audio|video)\/[a-z0-9.+-]+$/iu.test(part.media_type) && part.media_type !== "application/pdf") throw new Error("Unsupported Gemini input MIME type");
        if (part.source.type === "base64") return { inlineData: { mimeType: part.media_type, data: part.source.data } };
        const url = new URL(part.source.url);
        if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("Gemini fileData requires a credential-free HTTPS URL without fragment");
        return { fileData: { mimeType: part.media_type, fileUri: part.source.url } };
      }
      if (part.type === "tool_result" && message.role === "tool") {
        const identity = tool_ids.get(part.tool_call_id);
        if (!identity || identity.name !== part.tool_name) throw new Error("Gemini tool result has no matching call");
        const output = part.content.map(value => {
          if (value.type === "file") throw new Error("Gemini file tool results are not supported");
          return value.type === "json" ? value.value : value.text;
        });
        return { functionResponse: { ...(identity.upstream_id ? { id: identity.upstream_id } : {}), name: part.tool_name,
          response: { [part.outcome === "failed" ? "error" : "output"]: output } } };
      }
      throw new Error("Unsupported Gemini message content");
    });
    if (!parts.length) continue;
    const role = message.role === "assistant" ? "model" : "user";
    const previous = contents.at(-1);
    if (previous?.role === role) previous.parts.push(...parts); else contents.push({ role, parts });
  }
  return { contents, ...(system.length ? { systemInstruction: { parts: system } } : {}),
    ...(Object.keys(generation_config).length ? { generationConfig: generation_config } : {}),
    ...(call.tools?.length ? { tools: [{ functionDeclarations: call.tools.map(tool => ({ name: tool.name, description: tool.description, parametersJsonSchema: gemini_tool_schema(tool.input_schema) })) }] } : {}),
    ...(call.tool_choice ? { toolConfig: { functionCallingConfig: { mode: { auto: "AUTO", none: "NONE", required: "ANY", tool: "ANY" }[call.tool_choice.type],
      ...(call.tool_choice.type === "tool" ? { allowedFunctionNames: [call.tool_choice.tool_name] } : {}) } } } : {}),
  };
}

/** 检查 envelope 与可见内容一致后按原 part 顺序回放，禁止重复发送展示内容。 */
function assistant_parts(content: ModelContent[], tool_ids: Map<string, GeminiToolIdentity>): Record<string, unknown>[] {
  const envelopes = content.filter(part => part.type === "reasoning" && part.provider_metadata && continuation(part.provider_metadata, "google_gemini")?.kind === "gemini_parts");
  if (envelopes.length > 1) throw new Error("Duplicate Gemini parts envelope");
  const envelope = envelopes[0];
  if (envelope?.type === "reasoning") {
    const raw = continuation(envelope.provider_metadata, "google_gemini")!;
    if (envelope.text !== "" || content.some(part => part.type === "reasoning" && part !== envelope && part.provider_metadata)) throw new Error("Invalid Gemini envelope ownership");
    if (!Array.isArray(raw.parts) || !Array.isArray(raw.calls) || !raw.parts.length) throw new Error("Invalid Gemini parts envelope");
    const parts = raw.parts.map(gemini_part);
    const text = parts.filter(part => !part.thought).map(part => part.text ?? "").join("");
    const thoughts = parts.filter(part => part.thought).map(part => part.text ?? "").join("");
    const display_parts = content.filter(part => part.type === "text");
    const visible_thoughts = content.filter(part => part.type === "reasoning").map(part => part.text).join("");
    // 流只生成一个展示 text block；Session 可能省略纯空白块，并在工具执行后追加 UI 摘要。
    const has_display = display_parts[0]?.text === text;
    if (text.trim() && !has_display
      || visible_thoughts !== thoughts && (visible_thoughts.trim() || thoughts.trim())
      || content.some(part => !["text", "reasoning", "tool_call"].includes(part.type))) throw new Error("Gemini continuation content differs from original parts");
    const calls = content.filter(part => part.type === "tool_call");
    if (raw.calls.length !== calls.length || parts.filter(part => part.functionCall).length !== calls.length) throw new Error("Gemini continuation tool count mismatch");
    const seen = new Set<number>();
    raw.calls.forEach((value: unknown, index: number) => {
      const binding = gemini_object(value);
      if (!Number.isSafeInteger(binding.part_index) || seen.has(binding.part_index)) throw new Error("Invalid Gemini tool binding");
      seen.add(binding.part_index);
      const native = parts[binding.part_index]?.functionCall;
      const call = calls[index]!;
      if (!native || binding.tool_call_id !== call.tool_call_id || native.name !== call.tool_name) throw new Error("Gemini continuation tool mismatch");
      register_tool(tool_ids, call.tool_call_id, native.name, native.id);
      const metadata = continuation(call.provider_metadata, "google_gemini");
      if (metadata && (metadata.kind !== "gemini_tool" || JSON.stringify(metadata.part) !== JSON.stringify(parts[binding.part_index]))) throw new Error("Gemini tool metadata differs from envelope");
      // 已发布 UI 的 input 会被 Session 投影压缩；签名参数始终取两个一致的原生 metadata。
      if (!metadata && JSON.stringify(native.args ?? {}) !== JSON.stringify(call.input)) throw new Error("Gemini continuation tool input mismatch");
    });
    const summaries = (has_display ? display_parts.slice(1) : display_parts).map(part => ({ text: part.text }));
    return [...parts as Record<string, unknown>[], ...summaries];
  }
  return content.map(part => {
    if (part.type === "text") return { text: part.text };
    if (part.type === "reasoning") {
      const raw = continuation(part.provider_metadata, "google_gemini");
      if (raw) throw new Error("Invalid Gemini reasoning continuation");
      return { thought: true, text: part.text, ...(part.signature ? { thoughtSignature: part.signature } : {}) };
    }
    if (part.type === "tool_call") {
      const raw = continuation(part.provider_metadata, "google_gemini");
      if (raw && raw.kind !== "gemini_tool") throw new Error("Invalid Gemini tool continuation");
      const native: GeminiPart = raw ? gemini_part(raw.part) : { functionCall: { name: part.tool_name, args: gemini_object(part.input) } };
      if (!native.functionCall || native.functionCall.name !== part.tool_name || JSON.stringify(native.functionCall.args ?? {}) !== JSON.stringify(part.input)) throw new Error("Gemini tool continuation mismatch");
      register_tool(tool_ids, part.tool_call_id, part.tool_name, native.functionCall.id);
      return native as Record<string, unknown>;
    }
    throw new Error("Unsupported Gemini assistant content");
  });
}

/** 上下文 ID 不能重复，上游 ID 则允许在不同模型轮次重新出现。 */
function register_tool(tool_ids: Map<string, GeminiToolIdentity>, id: string, name: string, upstream_id?: string): void {
  if (tool_ids.has(id)) throw new Error("Duplicate Gemini context tool ID");
  tool_ids.set(id, { name, ...(upstream_id ? { upstream_id } : {}) });
}
