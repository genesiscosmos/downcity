/** 标准 OpenAI Responses Channel；独立维护 item 生命周期，不依赖服务端 response 存储。 */
import { AIChannel } from "./AIChannel.js";
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../types/AI.js";
import type { StandardAIChannelOptions } from "../../types/StandardAIChannel.js";
import { prepare_connection, stream_standard_request, validate_connection } from "./channels/Transport.js";
import { responses_request, responses_state } from "./channels/ResponsesCodec.js";
export class ResponseChannel extends AIChannel {
  private readonly connection: StandardAIChannelOptions;
  constructor(options: StandardAIChannelOptions) {
    const connection = validate_connection(options, "https://api.openai.com/v1");
    super(connection); this.connection = connection;
  }
  protected async prepare_stream(input: AIChannelStreamInput) {
    const connection = await prepare_connection(input, this.connection);
    return (next: AIChannelStreamInput) => stream_standard_request(next, connection, "/responses", "openai_responses", responses_request(next), responses_state);
  }
  protected stream(input: AIChannelStreamInput): Promise<AIChannelStreamResult> {
    return stream_standard_request(input, this.connection, "/responses", "openai_responses", responses_request(input), responses_state);
  }
}
