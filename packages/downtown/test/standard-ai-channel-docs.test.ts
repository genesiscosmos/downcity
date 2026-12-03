/** Homepage 标准 Channel 示例的编译检查；仅构造声明，不执行上游请求。 */
import {
  AIService,
  CompletionsChannel,
  ResponseChannel,
  AnthropicChannel,
  read_required_env,
} from "@downcity/downtown";

const channel = new ResponseChannel({
  id: "gateway",
  base_url: "https://gateway.example/prefix/v1",
  env: { GATEWAY_API_KEY: "Gateway API key" },
  api_key: (input) => read_required_env(input, "GATEWAY_API_KEY"),
  headers: { "User-Agent": "Duobox/1.0" },
});

const ai_service = new AIService();
ai_service.use(channel.model({
  id: "work",
  name: "Work model",
  upstream_model: "provider/model",
  context_window: 128_000,
}));

void CompletionsChannel;
void AnthropicChannel;
