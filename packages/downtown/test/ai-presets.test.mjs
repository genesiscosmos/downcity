/** Node 本地 AI 预设与代码模型共用同一份 AIService 目录。 */
import assert from "node:assert/strict";
import test from "node:test";
import { AIService, CompletionsChannel } from "@downcity/downtown";
import { parse_ai_presets } from "@downcity/downtown/node";

const preset = `
[provider.gateway]
type = "openai_chat_completions"
api_key_env = "TEST_GATEWAY_API_KEY"
[model.chat]
id = "chat"
name = "Chat"
provider = "gateway"
`;

test("四种协议都能与代码注册共存，省略 upstream_model 时使用公开 ID", () => {
  for (const protocol of ["openai_chat_completions", "openai_responses", "anthropic_messages", "google_gemini"]) {
    const service = new AIService();
    const channel = new CompletionsChannel({ id: "custom", api_key: "fixture" });
    service.use(parse_ai_presets(preset.replace("openai_chat_completions", protocol)));
    service.use(channel.model({ id: "code", name: "Code", upstream_model: "custom-model" }));
    assert.deepEqual(service.listModels().map(model => [model.id, model.channel_id, model.upstream_model]), [
      ["chat", "gateway", "chat"], ["code", "custom", "custom-model"],
    ]);
    assert.throws(() => service.use(channel.model({ id: "chat", name: "Other", upstream_model: "other" })), /Duplicate model: chat/);
  }
});

test("配置错误指出字段，不回显密钥", () => {
  assert.deepEqual(parse_ai_presets(""), []);
  assert.throws(() => parse_ai_presets(preset.replace("openai_chat_completions", "unknown")), /provider.gateway.type/);
  assert.throws(() => parse_ai_presets(preset.replace('provider = "gateway"', 'provider = "missing"')), /model.chat.provider/);
  assert.throws(() => parse_ai_presets(preset.replace('api_key_env = "TEST_GATEWAY_API_KEY"', 'api_key = "sensitive-fixture"')), (error) =>
    /provider.gateway.*api_key_env/.test(error.message) && !error.message.includes("sensitive-fixture"));
  assert.throws(() => parse_ai_presets(`${preset}\n[model.other]\nid = "chat"\nname = "Other"\nprovider = "gateway"`), /model.other.id.*duplicate/);
});

test("模型能力字段：description、context_window、tags、meta、pricing", () => {
  const [model] = parse_ai_presets(`${preset}
description = "Chat model"
context_window = 128000
tags = ["chat", "fast"]
[model.chat.meta]
region = "global"
limits = { nested = [1, 2] }
[model.chat.pricing]
currency = "USD"
unit = "token"
scale = 1000000
[model.chat.pricing.rates]
input = 0.15
output = 0.6
[model.chat.pricing.dimensions]
tier = "standard"
`);
  assert.equal(model.description, "Chat model");
  assert.equal(model.context_window, 128000);
  assert.deepEqual(model.tags, ["chat", "fast"]);
  assert.deepEqual(model.meta, { region: "global", limits: { nested: [1, 2] } });
  assert.deepEqual(model.pricing, [{
    currency: "USD",
    unit: "token",
    scale: 1000000,
    rates: { input: 0.15, output: 0.6 },
    dimensions: { tier: "standard" },
  }]);
});

test("pricing 支持多个方案，并校验无效值", () => {
  const [model] = parse_ai_presets(`${preset}
[[model.chat.pricing]]
currency = "USD"
unit = "token"
rates = { input = 0.15 }
[[model.chat.pricing]]
currency = "USD"
unit = "image"
rates = { output = 0.05 }
dimensions = { resolution = "1024" }
`);
  assert.equal(model.pricing.length, 2);
  assert.deepEqual(model.pricing[1].dimensions, { resolution: "1024" });
  assert.throws(
    () => parse_ai_presets(`${preset}\n[model.chat.pricing]\ncurrency = "USD"\nunit = "token"\nrates = { input = -1 }\n`),
    /pricing/,
  );
  assert.throws(
    () => parse_ai_presets(`${preset}\n[model.chat.meta]\nwhen = 2026-01-01\n`),
    /meta/,
  );
});
