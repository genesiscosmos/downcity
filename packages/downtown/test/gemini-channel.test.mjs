/** Gemini 原生协议边界验收；注入 fetch，不读取密钥、不执行真实付费调用。 */
import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { build_error_response } from "../bin/downtown/http/error-response.js";
import { requestRaw } from "../bin/pact/http.js";
import { GeminiChannel } from "../bin/index.js";
import { ModelStreamValidator } from "@downcity/type";
import { decode_city_language_model_request } from "../bin/service/ai/language-model-stream.js";
import { gemini_request } from "../bin/service/ai/channels/GeminiRequest.js";
import { GeminiDiagnostics } from "../bin/service/ai/channels/GeminiDiagnostics.js";

const ctx = { env: () => "fixture-secret", locals: {} };
const tools = [{ name: "lookup", description: "Lookup", input_schema: { type: "object", properties: { q: { type: "string" } }, additionalProperties: false } }];
const call = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }], tools };
const frame = value => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\r\n\r\n`;
const candidate = (parts = [], finish_reason) => ({ candidates: [{ index: 0, content: { role: "model", parts }, ...(finish_reason ? { finishReason: finish_reason } : {}) }] });
const stop = candidate([{ text: "done" }], "STOP");
function synthetic_fetch(values, capture = () => {}) {
  return async (url, init) => {
    capture(url, init, JSON.parse(init.body));
    const bytes = new TextEncoder().encode(values.map(frame).join(""));
    let offset = 0;
    return new Response(new ReadableStream({ pull(controller) {
      if (offset === bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset += Math.min(5, bytes.length - offset)));
    } }), { headers: { "x-request-id": "gemini-fixture" } });
  };
}
async function execute(values, input = call, options = {}) {
  const channel = new GeminiChannel({ id: "g", api_key: "fixture-secret", fetch: synthetic_fetch(values), ...options });
  const model = channel.model({ id: "fixture", name: "Fixture", upstream_model: "provider/model" });
  const result = await model.runtime.stream(ctx, input);
  const events = []; const validator = new ModelStreamValidator();
  for await (const event of result.stream) { validator.accept(event); events.push(event); }
  validator.finish();
  return events;
}
function history(events) {
  const parts = new Map();
  for (const event of events) {
    if (event.type === "text_start" || event.type === "reasoning_start") parts.set(event.content_id, { type: event.type === "text_start" ? "text" : "reasoning", text: "" });
    if (event.type === "text_delta" || event.type === "reasoning_delta") parts.get(event.content_id).text += event.delta;
    if (event.type === "reasoning_finish" && event.provider_metadata) parts.get(event.content_id).provider_metadata = event.provider_metadata;
    if (event.type === "tool_call_start") parts.set(event.content_id, { type: "tool_call", tool_call_id: event.tool_call_id, tool_name: event.tool_name });
    if (event.type === "tool_call_finish") Object.assign(parts.get(event.content_id), { input: event.input, provider_metadata: event.provider_metadata });
  }
  return { role: "assistant", content: [...parts.values()] };
}
function request(input = call, provider_options, reasoning) {
  return gemini_request({ call: input, model: { id: "fixture", upstream_model: "model" }, env: () => undefined, provider_options, reasoning });
}

test("Gemini binds credentials once, preserves root, encodes model segment and chooses exact authentication", async () => {
  for (const auth_mode of ["api_key", "bearer"]) {
    let resolutions = 0; let requests = 0;
    const channel = new GeminiChannel({ id: "g", base_url: "https://gateway.invalid/prefix/", auth_mode, api_version: "v1",
      api_key: input => { resolutions++; return input.env("KEY"); }, fetch: synthetic_fetch([stop], (url, init, body) => {
        requests++;
        assert.equal(url, "https://gateway.invalid/prefix/v1/models/provider%2Fmodel:streamGenerateContent?alt=sse");
        assert.equal(init.headers[auth_mode === "api_key" ? "x-goog-api-key" : "authorization"], auth_mode === "api_key" ? "fixture-secret" : "Bearer fixture-secret");
        assert.equal(init.headers[auth_mode === "api_key" ? "authorization" : "x-goog-api-key"], undefined);
        assert.equal(init.headers["x-api-key"], undefined); assert.equal(init.headers["anthropic-version"], undefined);
        assert.equal(init.redirect, "error"); assert.equal(body.model, undefined);
      }) });
    assert.equal(resolutions, 0);
    const model = channel.model({ id: "fixture", name: "Fixture", upstream_model: "provider/model" });
    const prepared = await model.runtime.prepare_stream(ctx, call);
    assert.equal(resolutions, 1); assert.equal(requests, 0);
    const result = await prepared(ctx, call);
    for await (const _event of result.stream) {}
    assert.equal(resolutions, 1); assert.equal(requests, 1);
  }
  await execute([stop], call, { fetch: synthetic_fetch([stop], url => assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/provider%2Fmodel:streamGenerateContent?alt=sse")) });
  for (const name of ["x-goog-api-key", "X-Goog-Api-Key", "Authorization"]) assert.throws(() => new GeminiChannel({ id: "g", api_key: "f", headers: { [name]: "override" } }));
  for (const options of [{ auth_mode: "guess" }, { api_version: "../v1" }, { base_url: "http://localhost" }]) assert.throws(() => new GeminiChannel({ id: "g", api_key: "f", ...options }));
});

test("all signed/empty text parts and late signatures survive ordered replay without duplicated visible text", async () => {
  const native = [{ thought: true, text: "思考", thoughtSignature: "thought-sig" }, { text: "你", thoughtSignature: "text-sig" },
    { text: "好" }, { text: "", thoughtSignature: "empty-sig" }, { functionCall: { id: "upstream", name: "lookup", args: { q: "value" } } },
    { thoughtSignature: "late-sig" }, { functionCall: { name: "lookup", args: {} }, thoughtSignature: "call-sig" }];
  const values = [candidate(native.slice(0, 2)), candidate(native.slice(2, 5)), candidate(native.slice(5), "STOP")];
  const events = await execute(values);
  assert.equal(events.at(-1).finish_reason, "tool_call");
  const assistant = history(events);
  const envelope = assistant.content.find(part => part.provider_metadata?.value.kind === "gemini_parts");
  assert.equal(envelope.text, "");
  assert.deepEqual(envelope.provider_metadata.value.parts, native);
  assert.equal(events.filter(event => event.type === "text_delta").map(event => event.delta).join(""), "你好");
  const tool_calls = assistant.content.filter(part => part.type === "tool_call");
  assert.notEqual(tool_calls[0].tool_call_id, "upstream");
  assert.notEqual(tool_calls[0].tool_call_id, tool_calls[1].tool_call_id);
  const tool_result = { role: "tool", content: tool_calls.map(part => ({ type: "tool_result", tool_call_id: part.tool_call_id, tool_name: part.tool_name,
    outcome: "succeeded", content: [{ type: "json", value: { ok: true } }] })) };
  const next_call = { ...call, messages: [...call.messages, assistant, tool_result, { role: "user", content: [{ type: "text", text: "continue" }] }] };
  decode_city_language_model_request({ protocol_version: 1, model_id: "fixture", call: next_call });
  const body = request(next_call);
  assert.deepEqual(body.contents[1].parts, native);
  assert.equal(body.contents[2].parts[0].functionResponse.id, "upstream");
  assert.equal(Object.hasOwn(body.contents[2].parts[1].functionResponse, "id"), false);
  assert.equal(body.contents[2].parts[2].text, "continue");
  const projected = structuredClone(next_call);
  projected.messages[1].content.find(part => part.type === "tool_call").input = { args: { content: "published UI summary" } };
  projected.messages[1].content.push({ type: "text", text: "UI was published" });
  assert.deepEqual(request(projected).contents[1].parts, [...native, { text: "UI was published" }]);
  const corrupt_metadata = JSON.parse(JSON.stringify(projected));
  corrupt_metadata.messages[1].content.find(part => part.type === "tool_call").provider_metadata.value.part.functionCall.args = { q: "edited" };
  assert.throws(() => request(corrupt_metadata), /metadata differs/);
  const second = history(await execute(values)).content.filter(part => part.type === "tool_call");
  assert.notEqual(second[0].tool_call_id, tool_calls[0].tool_call_id);
  const changed = structuredClone(next_call);
  changed.messages[1].content.find(part => part.type === "text").text = "edited";
  assert.throws(() => request(changed), /differs/);
  const foreign = structuredClone(next_call);
  foreign.messages[1].content[0].provider_metadata.protocol = "anthropic_messages";
  assert.throws(() => request(foreign), /different upstream protocol/);
});

test("Gemini usage replaces snapshots, includes explicit tool prompt/thought counts and never fabricates absent fields", async () => {
  const events = await execute([{ usageMetadata: { promptTokenCount: 3, totalTokenCount: 3 } }, stop,
    { usageMetadata: { promptTokenCount: 10, toolUsePromptTokenCount: 2, candidatesTokenCount: 4, thoughtsTokenCount: 3, totalTokenCount: 19, cachedContentTokenCount: 5 } }]);
  assert.deepEqual(events.find(event => event.type === "model_usage").usage, { input_tokens: 12, output_tokens: 7, total_tokens: 19, cached_input_tokens: 5, reasoning_tokens: 3 });
  for (const [raw, expected] of [[{ promptTokenCount: 7 }, { input_tokens: 7 }], [{ candidatesTokenCount: 2 }, {}],
    [{ promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }, { input_tokens: 3, output_tokens: 2, total_tokens: 5 }],
    [{ promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 8 }, { input_tokens: 3, total_tokens: 8 }],
    [{ candidatesTokenCount: 2, thoughtsTokenCount: 3 }, { output_tokens: 5, reasoning_tokens: 3 }]]) {
    const result = await execute([stop, { usageMetadata: raw }]);
    assert.deepEqual(result.find(event => event.type === "model_usage")?.usage ?? {}, expected);
  }
  for (const raw of [{ promptTokenCount: -1 }, { thoughtsTokenCount: 0.5 }, { promptTokenCount: 3, candidatesTokenCount: 2, thoughtsTokenCount: 1, totalTokenCount: 9 },
    { promptTokenCount: 2, cachedContentTokenCount: 3 }]) assert.equal((await execute([stop, { usageMetadata: raw }])).at(-1).type, "model_error");
});

test("blocking is a normal content_filter; EOF without semantic terminal and read failure remain transport errors", async () => {
  for (const value of [{ promptFeedback: { blockReason: "SAFETY" } }, candidate([], "SAFETY"), candidate([], "RECITATION")]) {
    const events = await execute([value]); assert.equal(events.at(-1).finish_reason, "content_filter");
  }
  for (const values of [[], [candidate([{ text: "partial" }])], [{ usageMetadata: { promptTokenCount: 1 } }]]) {
    const events = await execute(values); assert.equal(events.at(-1).error.code, "transport_error");
    assert.equal(events.some(event => event.type === "model_finish"), false);
  }
  const values = [stop, { usageMetadata: { promptTokenCount: 1 } }];
  assert.equal((await execute(values)).at(-1).type, "model_finish");
  for (const tail of [candidate([{ text: "extra" }]), candidate([], "STOP"), { promptFeedback: { blockReason: "SAFETY" } }, { usageMetadata: {}, promptFeedback: { safetyRatings: [] } }, "[DONE]", { unexpected: "value" }]) {
    assert.equal((await execute([stop, tail])).at(-1).type, "model_error");
  }
  for (const value of [{ candidates: [{}, {}] }, candidate([], "MALFORMED_FUNCTION_CALL"), candidate([{ inlineData: { data: "xxx" } }], "STOP")]) assert.equal((await execute([value])).at(-1).error.code, "provider_error");
});

test("tools never complete before normal EOF and STOP; truncation and unsupported argument streams cannot execute", async () => {
  const native = { functionCall: { id: "up", name: "lookup", args: { q: "complete" } } };
  for (const reason of ["MAX_TOKENS", "SAFETY"]) {
    const events = await execute([candidate([native], reason)]);
    assert.equal(events.find(event => event.type === "tool_call_finish").input_error, "Gemini tool call was not completed with STOP");
    assert.deepEqual(events.find(event => event.type === "tool_call_finish").input, native.functionCall.args);
    // 参数作为历史保留，但 input_error 禁止进入工具执行。
    assert.deepEqual(request({ ...call, messages: [...call.messages, history(events)] }).contents[1].parts, [native]);
  }
  for (const values of [[candidate([native])], [candidate([native]), candidate([native], "STOP")],
    [candidate([{ functionCall: { name: "lookup", args: '{"q":' } }], "STOP")],
    [candidate([{ functionCall: { name: "lookup", partialArgs: [{ stringValue: "fragment" }] } }], "STOP")],
    [candidate([{ functionCall: { name: "undeclared", args: {} } }], "STOP")], [candidate([native], "STOP"), candidate([{ text: "bad tail" }])]]) {
    const events = await execute(values);
    assert.equal(events.at(-1).type, "model_error");
    assert.equal(events.some(event => event.type === "tool_call_finish"), false);
  }
  let complete;
  const channel = new GeminiChannel({ id: "g", api_key: "f", fetch: async () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(frame(candidate([native], "STOP")))); complete = () => controller.close();
  } })) });
  const result = await channel.model({ id: "m", name: "M", upstream_model: "m" }).runtime.stream(ctx, call);
  const reader = result.stream.getReader();
  const before_eof = [];
  while (!before_eof.some(event => event.type === "tool_call_delta")) before_eof.push((await reader.read()).value);
  assert.equal(before_eof.some(event => event.type === "tool_call_finish"), false);
  complete();
  const after_eof = [];
  for (;;) { const next = await reader.read(); if (next.done) break; after_eof.push(next.value); }
  assert.equal(after_eof.some(event => event.type === "tool_call_finish" && !event.input_error), true);
});

test("explicit thinking controls, schema subset, tool choice and multimodal input have deterministic request rules", () => {
  const body = request({ ...call, max_output_tokens: 50, temperature: 0.4, top_p: 0.9, top_k: 20, seed: 3, stop_sequences: ["END"], presence_penalty: 0.1, frequency_penalty: 0.2,
    response_format: { type: "json_schema", name: "result", schema: { type: "object", properties: { q: { type: "string" } }, additionalProperties: false } }, tool_choice: { type: "tool", tool_name: "lookup" } },
    { thinking_config: { thinkingBudget: 1024, includeThoughts: false } }, { effort: "max" });
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingBudget: 1024, includeThoughts: false });
  assert.deepEqual(body.tools[0].functionDeclarations[0].parametersJsonSchema, tools[0].input_schema);
  assert.equal(body.generationConfig.responseJsonSchema.additionalProperties, false);
  assert.equal(body.generationConfig.maxOutputTokens, 50);
  assert.deepEqual(body.toolConfig.functionCallingConfig, { mode: "ANY", allowedFunctionNames: ["lookup"] });
  assert.equal(request(call, undefined, { effort: "high" }).generationConfig.thinkingConfig.thinkingLevel, "high");
  assert.throws(() => request(call, undefined, { effort: "max" }), /thinkingLevel/);
  for (const value of [{ thinkingBudget: 1, thinkingLevel: "high" }, { thinkingBudget: -2 }, { thinkingBudget: 1.2 }, { includeThoughts: "true" }, { bad: true }]) assert.throws(() => request(call, { thinking_config: value }));
  for (const schema of [{ type: "string", pattern: "^x" }, { oneOf: [{ type: "string" }, { type: "number" }] }, { type: "object", properties: { q: { minLength: 2 } } }]) assert.throws(() => request({ ...call, response_format: { type: "json_schema", name: "result", schema } }), /Schema/);
  assert.throws(() => request(call, { model: "override" }), /Unsupported provider option/);
  const file = source => ({ type: "file", media_type: "application/pdf", source });
  const media = request({ messages: [{ role: "system", content: [{ type: "text", text: "system" }] }, { role: "user", content: [file({ type: "base64", data: "YWJj" }), file({ type: "url", url: "https://files.example/a.pdf" })] }] });
  assert.equal(media.systemInstruction.parts[0].text, "system");
  assert.equal(media.contents[0].parts[0].inlineData.data, "YWJj");
  assert.equal(media.contents[0].parts[1].fileData.fileUri, "https://files.example/a.pdf");
  for (const url of ["http://files.example/a", "gs://bucket/a", "https://u:p@files.example/a", "https://files.example/a#f"]) assert.throws(() => request({ messages: [{ role: "user", content: [file({ type: "url", url })] }] }));
});

test("tool JSON Schema preserves Zod dialect, constraints and recursive JSON values independently of output schema limits", async () => {
  const schemas = [
    z.toJSONSchema(z.strictObject({ file_path: z.string().min(1), range: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("lines"), limit: z.number().int().min(1).max(2000).default(500) }),
      z.strictObject({ type: z.literal("bytes"), offset: z.number().int().nonnegative() }),
    ]).optional(), pattern: z.string().regex(/^x/).max(100).optional() })),
    z.toJSONSchema(z.object({ action: z.string().optional(), args: z.json().optional() })),
  ];
  const snapshot = structuredClone(schemas);
  let requests = 0;
  const input = { ...call, tools: schemas.map((input_schema, index) => ({ name: `tool_${index}`, description: "Fixture", input_schema })) };
  await execute([stop], input, { fetch: synthetic_fetch([stop], (_url, _init, body) => {
    requests++;
    assert.deepEqual(body.tools[0].functionDeclarations.map(tool => tool.parametersJsonSchema), snapshot);
  }) });
  assert.equal(requests, 1);
  assert.deepEqual(schemas, snapshot);
  let rejected_requests = 0;
  await assert.rejects(() => execute([], input, { fetch: async (_url, init) => {
    rejected_requests++;
    assert.deepEqual(JSON.parse(init.body).tools[0].functionDeclarations.map(tool => tool.parametersJsonSchema), snapshot);
    return Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message: "Endpoint rejected tool schema" } }, { status: 400 });
  } }), error => {
    assert.equal(error.model_error.code, "invalid_request");
    assert.equal(error.model_error.error_source, "upstream");
    assert.equal(error.statusCode, 400);
    return true;
  });
  assert.equal(rejected_requests, 1);
});

test("pre-network validation failures cross the HTTP client as classified errors without leaking input", async () => {
  let requests = 0;
  const channel = new GeminiChannel({ id: "g", api_key: "fixture-secret", fetch: async () => { requests++; throw new Error("Unexpected fetch"); } });
  const model = channel.model({ id: "m", name: "M", upstream_model: "m" });
  const foreign = { ...call, messages: [...call.messages, { role: "assistant", content: [{ type: "reasoning", text: "private-reasoning",
    provider_metadata: { protocol: "openai_chat_completions", value: { private: "private-metadata" } } }] }] };
  for (const [input, expected] of [[foreign, /different upstream protocol; start a new conversation/],
    [{ ...call, response_format: { type: "json_schema", name: "result", schema: { type: "string", pattern: "private-pattern" } } }, /structured output/],
    [{ ...call, messages: [{ role: "user", content: [{ type: "file", media_type: "application/pdf", source: { type: "url", url: "private-invalid-url" } }] }] }, /request encoding failed/]]) {
    await assert.rejects(async () => {
      let failure;
      try { await model.runtime.stream(ctx, input); } catch (error) { failure = error; }
      assert.ok(failure?.cause instanceof Error);
      await requestRaw({ url: "https://downcity.invalid/stream", init: {}, fetch: async () => build_error_response(failure, "fixture-request") });
    }, error => {
      assert.equal(error.status, 400);
      assert.equal(error.model_error.code, "invalid_request");
      assert.equal(error.model_error.error_phase, "validate");
      assert.equal(error.model_error.error_source, "channel");
      assert.equal(error.model_error.retryable, false);
      assert.match(error.message, expected);
      for (const secret of ["fixture-secret", "private-reasoning", "private-metadata", "private-pattern", "private-invalid-url"]) assert.equal(JSON.stringify(error).includes(secret), false);
      return true;
    });
  }
  assert.equal(requests, 0);
});

test("errors and diagnostics redact credentials and never expose text, signatures or tool arguments", async () => {
  const logs = []; const original = console.info;
  console.info = (...args) => logs.push(args);
  try {
    const events = await execute([candidate([{ text: "private-output", thoughtSignature: "private-signature" }, { functionCall: { name: "lookup", args: { q: "private-arg" } } }], "STOP")]);
    assert.equal(events.at(-1).type, "model_finish");
    const diagnostic = JSON.stringify(logs);
    for (const secret of ["private-output", "private-signature", "private-arg", "fixture-secret"]) assert.equal(diagnostic.includes(secret), false);
    assert.equal(logs[0][1].frame_count, 1); assert.equal(typeof logs[0][1].first_frame_ms, "number");
    const timing = new GeminiDiagnostics("timing-fixture", Date.now() - 5000);
    timing.observe_frame(JSON.stringify(stop)); timing.finish("eof");
    assert.ok(logs.at(-1)[1].first_frame_ms >= 5000, "latency must include time before response headers");
    const errors = await execute([{ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "fixture-secret quota" } }]);
    assert.equal(JSON.stringify(errors).includes("fixture-secret"), false);
    assert.equal(errors.at(-1).type, "model_error");
    assert.equal(errors.at(-1).error.code, "rate_limited");
    assert.equal(errors.at(-1).error.status_code, 429);
  } finally { console.info = original; }
  await assert.rejects(() => execute([], call, { fetch: async () => { throw new Error("fixture-secret connection"); } }), error => !error.message.includes("fixture-secret"));
  let signal; let cancelled = false;
  const channel = new GeminiChannel({ id: "g", api_key: "f", fetch: async (_url, init) => { signal = init.signal; return new Response(new ReadableStream({ cancel() { cancelled = true; } })); } });
  const result = await channel.model({ id: "m", name: "M", upstream_model: "m" }).runtime.stream(ctx, call);
  const reader = result.stream.getReader(); await reader.read(); await reader.cancel();
  assert.equal(signal.aborted, true); assert.equal(cancelled, true);
});

test("late read failure cannot finalize tools; whitespace-only display omission retains signed native parts", async () => {
  let fail_read;
  const native = { functionCall: { name: "lookup", args: { q: "safe" } } };
  const channel = new GeminiChannel({ id: "g", api_key: "f", fetch: async () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode(frame(candidate([native], "STOP"))));
    fail_read = () => controller.error(new Error("socket failed"));
  } })) });
  const result = await channel.model({ id: "m", name: "M", upstream_model: "m" }).runtime.stream(ctx, call);
  const reader = result.stream.getReader(); const events = [];
  while (!events.some(event => event.type === "tool_call_delta")) events.push((await reader.read()).value);
  fail_read();
  for (;;) { const next = await reader.read(); if (next.done) break; events.push(next.value); }
  assert.equal(events.at(-1).error.code, "transport_error");
  assert.equal(events.some(event => event.type === "tool_call_finish"), false);
  const parts = [{ text: " \n", thoughtSignature: "signed-whitespace" }];
  const assistant = history(await execute([candidate(parts, "STOP")]));
  assert.deepEqual(request({ ...call, messages: [...call.messages, assistant] }).contents[1].parts, parts);
  assistant.content = assistant.content.filter(part => part.type !== "text");
  assert.deepEqual(request({ ...call, messages: [...call.messages, assistant] }).contents[1].parts, parts);
  const unspecified = await execute([{ ...stop, promptFeedback: { blockReason: "BLOCK_REASON_UNSPECIFIED" } }]);
  assert.equal(unspecified.at(-1).finish_reason, "stop");
});
