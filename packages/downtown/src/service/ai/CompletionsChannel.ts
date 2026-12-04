/** 标准 OpenAI Chat Completions Channel；构造无 I/O，模型仍由 AIChannel.model 显式声明。 */
import { AIChannel } from "./AIChannel.js";
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../types/AI.js";
import type { StandardAIChannelOptions } from "../../types/StandardAIChannel.js";
import { prepare_connection, stream_standard_request, validate_connection } from "./channels/Transport.js";
import { completions_request, completions_state } from "./channels/CompletionsCodec.js";
export class CompletionsChannel extends AIChannel {
  private readonly connection: StandardAIChannelOptions;
  constructor(options: StandardAIChannelOptions) {
    const connection = validate_connection(options, "https://api.openai.com/v1");
    super(connection); this.connection = connection;
  }
  protected async prepare_stream(input: AIChannelStreamInput) {
    const connection = await prepare_connection(input, this.connection);
    return (next: AIChannelStreamInput) => stream_standard_request(next, connection, "/chat/completions", "openai_chat_completions", completions_request(next), (emit, key, request_id) => completions_state(emit, key, request_id, next.call.tools?.map((tool) => tool.name)));
  }
  protected stream(input: AIChannelStreamInput): Promise<AIChannelStreamResult> {
    return stream_standard_request(input, this.connection, "/chat/completions", "openai_chat_completions", completions_request(input), (emit, key, request_id) => completions_state(emit, key, request_id, input.call.tools?.map((tool) => tool.name)));
  }
}
