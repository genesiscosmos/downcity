/** 进程内 OpenAI-compatible ModelClient 与旧 Provider 调用入口，共用标准 Chat codec 和连接边界。 */
import { guard_model_stream, resolve_model_stream_policy } from "@downcity/type";
import type { ModelClient } from "@downcity/type";
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../types/AI.js";
import type { OpenAICompatibleModelAdapterOptions, OpenAICompatibleModelClientOptions } from "../../types/OpenAICompatibleModel.js";
import { completions_request, completions_state } from "./channels/CompletionsCodec.js";
import { stream_standard_request, validate_connection } from "./channels/Transport.js";

/** 创建不依赖 Downtown HTTP 的进程内 OpenAI-compatible ModelClient。 */
export function create_openai_compatible_model(
  options: OpenAICompatibleModelClientOptions,
): ModelClient {
  const policy = resolve_model_stream_policy(options.model_stream);
  return {
    id: options.id,
    model_stream_policy: policy,
    async stream(call, signal) {
      const result = await guard_model_stream((attempt_signal) => stream_openai_compatible_model({
        call,
        model: { id: options.id, upstream_model: options.upstream_model },
        env: () => undefined,
        ...(call.reasoning?.enabled && call.reasoning.effort
          ? { reasoning: { effort: call.reasoning.effort, source: "request" } }
          : {}),
        abort_signal: attempt_signal,
      }, options), signal, policy);
      return result.stream;
    },
  };
}

/** 发送一次标准 Chat Completions 调用，与 CompletionsChannel 使用同一实现。 */
export function stream_openai_compatible_model(input: AIChannelStreamInput, options: OpenAICompatibleModelAdapterOptions): Promise<AIChannelStreamResult> {
  const connection = validate_connection({ id: input.model.id, ...options }, "https://api.openai.com/v1");
  return stream_standard_request(input, connection, "/chat/completions", "openai_chat_completions", completions_request(input), (emit, key, request_id) => completions_state(emit, key, request_id, input.call.tools?.map((tool) => tool.name)));
}
