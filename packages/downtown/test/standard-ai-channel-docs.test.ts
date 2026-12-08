/** Homepage 标准 Channel 示例的编译检查；仅构造声明，不执行上游请求。 */
import {
  AIService,
  CompletionsChannel,
  ResponseChannel,
  AnthropicChannel,
  GeminiChannel,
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

const gemini_channel = new GeminiChannel({
  id: "teamorouter-gemini",
  base_url: "https://api.teamorouter.ai",
  auth_mode: "bearer",
  env: { TEAMOROUTER_API_KEY: "TeamoRouter API key" },
  api_key: (input) => read_required_env(input, "TEAMOROUTER_API_KEY"),
});
const gemini_model = gemini_channel.model({
  id: "gemini-native",
  name: "Gemini 4 Neon",
  upstream_model: "gemini-4-neon",
});
void gemini_model;
