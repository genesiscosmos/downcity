/**
 * Gemini 原生 SSE Channel；复用标准连接、凭据、取消及流校验边界。
 * root 不包含版本路径；构造期间不解析凭据、不发现模型、不执行网络请求。
 */
import { AIChannel } from "./AIChannel.js";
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
    const model = input.model.upstream_model;
    if (!model || model === "." || model === ".." || /[\s\u0000-\u001f\u007f%\\?#]/u.test(model)) throw new Error("Invalid Gemini upstream model identifier");
    const path = `/${this.connection.api_version}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    return stream_standard_request(input, connection, path, "google_gemini", gemini_request(input),
      (emit, api_key, request_id) => gemini_state(emit, api_key, request_id, input.call),
      this.connection.auth_mode === "bearer" ? "bearer" : "goog_api_key");
  }
}
