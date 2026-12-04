/** 标准 Anthropic Messages Channel；完整 API root，显式认证，无模型发现或秘密管理。 */
import { AIChannel } from "./AIChannel.js";
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../types/AI.js";
import type { AnthropicChannelOptions } from "../../types/StandardAIChannel.js";
import { prepare_connection, stream_standard_request, validate_connection } from "./channels/Transport.js";
import { anthropic_request, anthropic_state } from "./channels/AnthropicCodec.js";
export class AnthropicChannel extends AIChannel {
  private readonly connection: AnthropicChannelOptions;
  constructor(options: AnthropicChannelOptions) {
    const connection = { ...validate_connection(options, "https://api.anthropic.com/v1"), auth_mode: options.auth_mode ?? "api_key", api_version: options.api_version ?? "2023-06-01" };
    if (!["api_key", "bearer"].includes(connection.auth_mode) || !/^\d{4}-\d{2}-\d{2}$/u.test(connection.api_version)) throw new Error("Invalid Anthropic authentication mode or API version");
    super(connection); this.connection = connection;
  }
  protected async prepare_stream(input: AIChannelStreamInput) {
    const connection = await prepare_connection(input, this.connection);
    return (next: AIChannelStreamInput) => stream_standard_request(next, connection, "/messages", "anthropic_messages", anthropic_request(next), anthropic_state, this.connection.auth_mode, this.connection.api_version);
  }
  protected stream(input: AIChannelStreamInput): Promise<AIChannelStreamResult> {
    return stream_standard_request(input, this.connection, "/messages", "anthropic_messages", anthropic_request(input), anthropic_state, this.connection.auth_mode, this.connection.api_version);
  }
}
