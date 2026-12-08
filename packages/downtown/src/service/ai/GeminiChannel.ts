/**
 * Gemini 原生 SSE Channel；复用标准连接、凭据、取消及流校验边界。
 * root 不包含版本路径；构造期间不解析凭据、不发现模型、不执行网络请求。
 */
import { AIChannel } from "./AIChannel.js";
import type { ModelError } from "@downcity/type";
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../types/AI.js";
import type { GeminiChannelOptions, StandardAIChannelOptions } from "../../types/StandardAIChannel.js";
import { prepare_connection, stream_standard_request, validate_connection } from "./channels/Transport.js";
import { gemini_request } from "./channels/GeminiRequest.js";
import { gemini_state } from "./channels/GeminiCodec.js";

/** 第四种标准语言协议：Google Gemini streamGenerateContent。 */
export class GeminiChannel extends AIChannel {
  private readonly connection: GeminiChannelOptions;

  constructor(options: GeminiChannelOptions) {
    const connection = { ...validate_connection(options, "https://generativelanguage.googleapis.com"),
      auth_mode: options.auth_mode ?? "api_key", api_version: options.api_version ?? "v1beta" };
    if (!["api_key", "bearer"].includes(connection.auth_mode) || !["v1beta", "v1"].includes(connection.api_version)) {
      throw new Error("Invalid Gemini authentication mode or API version");
    }
    super(connection);
    this.connection = connection;
  }

  protected async prepare_stream(input: AIChannelStreamInput) {
    const connection = await prepare_connection(input, this.connection);
    return (next: AIChannelStreamInput) => this.request(next, connection);
  }

  protected stream(input: AIChannelStreamInput): Promise<AIChannelStreamResult> {
    return this.request(input, this.connection);
  }

  /** 模型名作为单一路径段编码，禁止点段/百分号绕过 URL 路径边界。 */
  private request(input: AIChannelStreamInput, connection: StandardAIChannelOptions): Promise<AIChannelStreamResult> {
    let path: string;
    let body: Record<string, unknown>;
    try {
      const model = input.model.upstream_model;
      if (!model || model === "." || model === ".." || /[\s\u0000-\u001f\u007f%\\?#]/u.test(model)) throw new Error("Invalid Gemini upstream model identifier");
      path = `/${this.connection.api_version}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      body = gemini_request(input);
    } catch (cause) {
      // 只归类本地请求编码；固定文案不回显 URL、schema、历史内容或工具参数。
      const detail = cause instanceof Error ? cause.message : "";
      const message = detail === "Continuation belongs to a different upstream protocol"
        ? "Gemini continuation belongs to a different upstream protocol; start a new conversation for Gemini"
        : detail === "Unsupported Gemini JSON Schema keyword"
          ? "Gemini structured output uses an unsupported JSON Schema keyword"
          : "Gemini request encoding failed; check message content, schemas, model identifier and thinking configuration";
      const model_error: ModelError = { code: "invalid_request", message: `[channel/validate] ${message}`,
        error_source: "channel", error_phase: "validate", status_code: 400, retryable: false };
      throw Object.assign(new Error(model_error.message, { cause }), { model_error, statusCode: 400 });
    }
    return stream_standard_request(input, connection, path, "google_gemini", body,
      (emit, api_key, request_id) => gemini_state(emit, api_key, request_id, input.call),
      this.connection.auth_mode === "bearer" ? "bearer" : "goog_api_key");
  }
}
