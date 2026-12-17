/** 将 Node 宿主的 ai.toml 声明转换为标准 Channel 模型；解析不读取密钥，也不访问网络。 */
import { parse } from "smol-toml";
import { z } from "zod";
import { AnthropicChannel } from "../service/ai/AnthropicChannel.js";
import { CompletionsChannel } from "../service/ai/CompletionsChannel.js";
import { GeminiChannel } from "../service/ai/GeminiChannel.js";
import { ResponseChannel } from "../service/ai/ResponseChannel.js";
import type { ModelJsonValue } from "@downcity/type";
import type { AIModelDefinition } from "../types/AI.js";

const channels = {
  openai_chat_completions: CompletionsChannel,
  openai_responses: ResponseChannel,
  anthropic_messages: AnthropicChannel,
  google_gemini: GeminiChannel,
};
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u);
const nonempty = z.string().trim().min(1);
const json_value: z.ZodType<ModelJsonValue> = z.lazy(() => z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(json_value),
  z.record(z.string(), json_value),
], { error: "must be a JSON value" }));
const pricing_schema = z.strictObject({
  currency: nonempty,
  unit: nonempty,
  scale: z.number().positive().optional(),
  rates: z.record(z.string().trim().min(1), z.number().nonnegative()),
  dimensions: z.record(z.string().trim().min(1), z.string()).optional(),
});
const preset_schema = z.strictObject({
  provider: z.record(identifier, z.strictObject({
    type: z.enum(Object.keys(channels) as (keyof typeof channels)[]),
    base_url: nonempty.optional(),
    api_key_env: z.string().regex(/^[A-Z_][A-Z0-9_]*$/u),
  })).default({}),
  model: z.record(identifier, z.strictObject({
    id: nonempty,
    name: nonempty,
    provider: identifier,
    upstream_model: nonempty.optional(),
    description: nonempty.optional(),
    context_window: z.number().int().positive().optional(),
    tags: z.array(nonempty).optional(),
    meta: z.record(z.string(), json_value).optional(),
    pricing: z.union([pricing_schema, z.array(pricing_schema).min(1)], {
      error: "expected a pricing table or array of pricing tables",
    }).optional(),
  })).default({}),
});

/** 解析并校验 ai.toml；模型执行时才从 Node 进程环境取得凭据。 */
export function parse_ai_presets(source: string): AIModelDefinition[] {
  let raw: unknown;
  try {
    raw = parse(source);
  } catch {
    throw new Error("ai.toml: invalid TOML syntax");
  }
  const parsed = preset_schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const location = issue.path.join(".");
    const detail = issue.code === "unrecognized_keys"
      ? `unknown field: ${issue.keys.join(", ")}${
        location.startsWith("provider") && issue.keys.includes("api_key")
          ? "; use api_key_env to reference credentials" : ""
      }`
      : issue.message;
    throw new Error(`ai.toml${location ? ` ${location}` : ""}: ${detail}`);
  }
  const providers = new Map(Object.entries(parsed.data.provider).map(([id, provider]) => {
    const Channel = channels[provider.type];
    try {
      return [id, new Channel({
        id,
        base_url: provider.base_url,
        api_key: () => {
          const key = process.env[provider.api_key_env]?.trim();
          if (!key) throw new Error(`Missing credential environment variable ${provider.api_key_env}`);
          return key;
        },
      })] as const;
    } catch (error) {
      throw new Error(`ai.toml provider.${id}.base_url: ${(error as Error).message}`);
    }
  }));
  const ids = new Map<string, string>();
  return Object.entries(parsed.data.model).map(([alias, spec]) => {
    const { provider, upstream_model, ...model } = spec;
    const channel = providers.get(provider);
    if (!channel) throw new Error(`ai.toml model.${alias}.provider: unknown provider ${provider}`);
    const previous = ids.get(model.id);
    if (previous) throw new Error(`ai.toml model.${alias}.id: duplicate model ID ${model.id} (model.${previous})`);
    ids.set(model.id, alias);
    return channel.model({ ...model, upstream_model: upstream_model ?? model.id });
  });
}
