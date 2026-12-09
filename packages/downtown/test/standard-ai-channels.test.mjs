/** 三标准 Channel 的合成协议验收；仅使用注入 fetch 或临时隔离回环服务器。 */
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { AnthropicChannel, CompletionsChannel, ResponseChannel } from "../bin/index.js";
import { ModelStreamValidator } from "@downcity/type";
import { create_city_language_model_stream, decode_city_language_model_request } from "../bin/service/ai/language-model-stream.js";

const call = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] };
const ctx = { env: (key) => key === "KEY" ? "fixture-key" : undefined, locals: {} };
const tools = [{ name: "lookup", description: "Lookup", input_schema: { type: "object" } }];
const frame = (data) => `data: ${typeof data === "string" ? data : JSON.stringify(data)}\r\n\r\n`;
function synthetic_fetch(payload, capture = () => {}) {
  return async (url, init) => {
    capture(url, init, JSON.parse(init.body));
    const bytes = new TextEncoder().encode(payload);
    let offset = 0;
    return new Response(new ReadableStream({ pull(controller) {
      if (offset === bytes.length) { controller.close(); return; }
      // 所有UTF-8字符、CRLF及JSON均可能横跨片段。
      controller.enqueue(bytes.slice(offset, offset += Math.min(7, bytes.length - offset)));
    } }), { headers: { "content-type": "text/event-stream", "x-request-id": "fixture_request" } });
  };
}
async function execute(channel, input = call, signal) {
  const definition = channel.model({ id: "fixture", name: "Fixture", upstream_model: "provider/model" });
  const result = await definition.runtime.stream({ ...ctx, abort_signal: signal }, input);
  const events = []; const validator = new ModelStreamValidator();
  for await (const event of result.stream) { validator.accept(event); events.push(event); }
  validator.finish(); return events;
}
const chat_text = frame({ choices: [{ delta: { content: "你好" }, finish_reason: "stop" }] }) + frame("[DONE]");
function anthropic_fixture(usage = true, thinking_tokens) {
  return [
    { type: "message_start", message: { ...(usage ? { usage: { input_tokens: 3, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 1 } } : {}) } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "think" } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "signed" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "redacted_thinking", data: "opaque" } },
    { type: "content_block_stop", index: 1 },
    { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "call_a", name: "lookup", input: {} } },
    { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"q":' } },
    { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"你好"}' } },
    { type: "content_block_stop", index: 2 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, ...(usage ? { usage: { output_tokens: 4, ...(thinking_tokens !== undefined ? { output_tokens_details: { thinking_tokens } } : {}) } } : {}) },
    { type: "message_stop" },
  ].map(frame).join("");
}
const reasoning_item = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "encrypted", status: "completed" };
const tool_item = { type: "function_call", id: "fc_1", call_id: "call_r", name: "lookup", arguments: '{"q":"value"}', status: "completed" };
function responses_fixture(terminal = "response.completed", usage = { input_tokens: 5, output_tokens: 4, input_tokens_details: { cached_tokens: 2 }, output_tokens_details: { reasoning_tokens: 1 } }) {
  return [
    { type: "response.created", response: { status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "rs_1", summary: [] } },
    { type: "response.output_item.done", output_index: 0, item: reasoning_item },
    { type: "response.output_item.added", output_index: 1, item: { ...tool_item, arguments: "", status: "in_progress" } },
    { type: "response.function_call_arguments.delta", output_index: 1, delta: '{"q":' },
    { type: "response.function_call_arguments.delta", output_index: 1, delta: '"value"}' },
    { type: "response.output_item.done", output_index: 1, item: tool_item },
    { type: terminal, response: { status: terminal === "response.completed" ? "completed" : "incomplete", usage } },
  ].map(frame).join("");
}
function history(events) {
  const parts = []; const text = new Map(); const calls = new Map();
  for (const event of events) {
    if (event.type === "reasoning_start") { text.set(event.content_id, ""); parts.push({ type: "reasoning", text: "", content_id: event.content_id }); }
    if (event.type === "reasoning_delta") text.set(event.content_id, text.get(event.content_id) + event.delta);
    if (event.type === "reasoning_finish") Object.assign(parts.find((part) => part.content_id === event.content_id), { text: text.get(event.content_id), ...(event.signature ? { signature: event.signature } : {}), provider_metadata: event.provider_metadata });
    if (event.type === "tool_call_start") { const part = { type: "tool_call", tool_call_id: event.tool_call_id, tool_name: event.tool_name }; calls.set(event.content_id, part); parts.push(part); }
    if (event.type === "tool_call_finish") Object.assign(calls.get(event.content_id), { input: event.input, provider_metadata: event.provider_metadata });
  }
  parts.forEach((part) => delete part.content_id);
  return [{ role: "assistant", content: parts }, { role: "tool", content: parts.filter((part) => part.type === "tool_call").map((part) => ({ type: "tool_result", tool_call_id: part.tool_call_id, tool_name: part.tool_name, outcome: "succeeded", content: [{ type: "text", text: "result" }] })) }];
}

test("constructors do no I/O; full root, once-per-request credential binding and exact authentication", async () => {
  for (const [Channel, path, payload, auth] of [[CompletionsChannel, "/chat/completions", chat_text, "authorization"], [ResponseChannel, "/responses", responses_fixture(), "authorization"], [AnthropicChannel, "/messages", anthropic_fixture(), "x-api-key"]]) {
    let resolutions = 0; let requests = 0;
    const channel = new Channel({ id: "gateway", base_url: "https://gateway.invalid/prefix/v1/", api_key: async (input) => { resolutions++; return input.env("KEY"); }, env: { KEY: "Required gateway key" }, headers: { "User-Agent": "Duobox/fixture" }, fetch: synthetic_fetch(payload, (url, init, body) => {
      requests++; assert.equal(url, `https://gateway.invalid/prefix/v1${path}`); assert.equal(init.redirect, "error"); assert.equal(init.headers[auth], auth === "x-api-key" ? "fixture-key" : "Bearer fixture-key");
      assert.equal(init.headers["User-Agent"], "Duobox/fixture"); assert.equal(body.model, "provider/model");
      assert.equal(Object.hasOwn(body, "max_completion_tokens"), false);
      assert.equal(Object.hasOwn(body, "max_output_tokens"), false);
      assert.equal(Object.hasOwn(body, "max_tokens"), Channel === AnthropicChannel);
      if (Channel === AnthropicChannel) { assert.equal(init.headers["anthropic-version"], "2023-06-01"); assert.equal(body.max_tokens, 8192); }
    }) });
    assert.equal(resolutions, 0); assert.equal(requests, 0);
    const events = await execute(channel); assert.equal(events.at(-1).type, "model_finish"); assert.equal(resolutions, 1); assert.equal(requests, 1);
    assert.equal(JSON.stringify(channel.model({ id: "m", name: "M", upstream_model: "p" })).includes("fixture-key"), false);
  }
});

test("Chat interleaved tool indexes, fragmented names and partial usage are retained without invented zero", async () => {
  const payload = [
    { choices: [{ delta: { content: "text", tool_calls: [{ index: 0, id: "a", function: { name: "look", arguments: '{"q":' } }, { index: 1, id: "b", function: { name: "lookup", arguments: "{}" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "up", arguments: '"x"}' } }] }, finish_reason: "tool_calls" }] },
    { choices: [], usage: { prompt_tokens: 7 } },
  ].map(frame).join("") + frame("[DONE]");
  const events = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", fetch: synthetic_fetch(payload) }), { ...call, tools });
  assert.deepEqual(events.filter((event) => event.type === "tool_call_start").map((event) => [event.tool_call_id, event.tool_name]), [["a", "lookup"], ["b", "lookup"]]);
  assert.deepEqual(events.find((event) => event.type === "model_usage").usage, { input_tokens: 7 });
  assert.equal(events.at(-1).finish_reason, "tool_call");
});

test("Chat reasoning_details is accepted without duplicating reasoning text", async () => {
  const payload = [
    { choices: [{ delta: { role: "assistant", content: "", reasoning: "step 1", reasoning_details: [{ type: "reasoning.text", text: "step 1" }] }, finish_reason: null }] },
    { choices: [{ delta: { reasoning_details: [{ type: "reasoning.summary", summary: " step 2" }] }, finish_reason: null }] },
    { choices: [{ delta: { content: "done" }, finish_reason: "stop" }] },
    { choices: [{ delta: { role: "assistant", content: null, reasoning: null }, finish_reason: null }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
  ].map(frame).join("") + frame("[DONE]");
  const events = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", fetch: synthetic_fetch(payload) }));
  assert.equal(events.filter((event) => event.type === "reasoning_delta").map((event) => event.delta).join(""), "step 1 step 2");
  assert.equal(events.filter((event) => event.type === "text_delta").map((event) => event.delta).join(""), "done");
  assert.deepEqual(events.find((event) => event.type === "model_usage").usage, { input_tokens: 10, output_tokens: 5, total_tokens: 15 });
  assert.equal(events.at(-1).finish_reason, "stop");
  const trailing_content = [
    { choices: [{ delta: { content: "done" }, finish_reason: "stop" }] },
    { choices: [{ delta: { content: "extra" }, finish_reason: null }] },
  ].map(frame).join("") + frame("[DONE]");
  const failed = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", fetch: synthetic_fetch(trailing_content) }));
  assert.equal(failed.at(-1).type, "model_error");
  assert.match(failed.at(-1).error.message, /Content after finish reason/);
});

test("Responses opaque item and tool item metadata survive Downcity request validation and replay", async () => {
  const events = await execute(new ResponseChannel({ id: "r", api_key: "fixture", fetch: synthetic_fetch(responses_fixture()) }));
  assert.deepEqual(events.find((event) => event.type === "model_usage").usage, { input_tokens: 5, output_tokens: 4, total_tokens: 9, cached_input_tokens: 2, reasoning_tokens: 1 });
  const next_call = { ...call, messages: [...call.messages, ...history(events)] };
  decode_city_language_model_request({ protocol_version: 1, model_id: "fixture", call: next_call });
  let captured;
  await execute(new ResponseChannel({ id: "r", api_key: "fixture", fetch: synthetic_fetch(responses_fixture(), (_url, _init, body) => { captured = body; }) }), next_call);
  assert.deepEqual(captured.input[1], reasoning_item); assert.equal(captured.input[2].id, "fc_1"); assert.equal(captured.input[3].call_id, "call_r"); assert.equal(captured.store, false);
});

test("Anthropic signed/redacted thinking replays and cache accounting uses cumulative output once", async () => {
  const events = await execute(new AnthropicChannel({ id: "a", api_key: "fixture", auth_mode: "bearer", fetch: synthetic_fetch(anthropic_fixture(), (_url, init) => { assert.equal(init.headers.authorization, "Bearer fixture"); assert.equal(init.headers["x-api-key"], undefined); }) }));
  assert.deepEqual(events.find((event) => event.type === "model_usage").usage, { input_tokens: 10, output_tokens: 4, total_tokens: 14, cached_input_tokens: 5, cache_write_tokens: 2 });
  const next_call = { ...call, messages: [...call.messages, ...history(events)] }; let captured;
  decode_city_language_model_request({ protocol_version: 1, model_id: "fixture", call: next_call });
  await execute(new AnthropicChannel({ id: "a", api_key: "fixture", fetch: synthetic_fetch(anthropic_fixture(false), (_url, _init, body) => { captured = body; }) }), next_call);
  assert.deepEqual(captured.messages[1].content[0], { type: "thinking", thinking: "think", signature: "signed" });
  assert.deepEqual(captured.messages[1].content[1], { type: "redacted_thinking", data: "opaque" });
  assert.equal(captured.messages[2].content[0].tool_use_id, "call_a");
  for (const [Channel, payload, field] of [[CompletionsChannel, chat_text, "max_completion_tokens"], [ResponseChannel, responses_fixture(), "max_output_tokens"], [AnthropicChannel, anthropic_fixture(), "max_tokens"]]) {
    await execute(new Channel({ id: "explicit", api_key: "fixture", fetch: synthetic_fetch(payload, (_url, _init, body) => { assert.equal(body[field], 100); }) }), { ...call, max_output_tokens: 100 });
    const defaulted = new Channel({ id: "defaulted", api_key: "fixture", fetch: synthetic_fetch(payload, (_url, _init, body) => { assert.equal(body[field], 65536); }) });
    const model = defaulted.model({ id: "fixture", name: "Fixture", upstream_model: "provider/model", max_output_tokens: 65536 });
    assert.equal(Object.hasOwn(model, "max_output_tokens"), false);
    const stream = await model.runtime.prepare_stream(ctx, call);
    const result = await stream(ctx, call);
    for await (const _event of result.stream) {}
  }
});

test("Anthropic thinking usage preserves missing and zero values without counting output twice", async () => {
  for (const thinking_tokens of [undefined, 0, 3]) {
    const events = await execute(new AnthropicChannel({ id: "a", api_key: "fixture", fetch: synthetic_fetch(anthropic_fixture(true, thinking_tokens)) }));
    assert.deepEqual(events.find((event) => event.type === "model_usage").usage, {
      input_tokens: 10, output_tokens: 4, total_tokens: 14, cached_input_tokens: 5, cache_write_tokens: 2,
      ...(thinking_tokens !== undefined ? { reasoning_tokens: thinking_tokens } : {}),
    });
    assert.equal(events.at(-1).type, "model_finish");
  }
});

test("Anthropic invalid thinking usage cannot become successful metering", async () => {
  for (const thinking_tokens of [-1, 0.5, "3", 5, Number.MAX_SAFE_INTEGER + 1]) {
    const events = await execute(new AnthropicChannel({ id: "a", api_key: "fixture", fetch: synthetic_fetch(anthropic_fixture(true, thinking_tokens)) }));
    assert.equal(events.at(-1).type, "model_error");
    assert.equal(events.some((event) => event.type === "model_usage" || event.type === "model_finish"), false);
  }
});

test("no usage remains a successful text execution and completion resolves without billing facts", async () => {
  const events = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", fetch: synthetic_fetch(chat_text) }));
  assert.equal(events.some((event) => event.type === "model_usage"), false);
  const execution = create_city_language_model_stream({ stream: ReadableStream.from(events), model_id: "fixture", request_id: "fixture" });
  await execution.response.text(); const completion = await execution.completion;
  assert.equal(completion.outcome, "succeeded"); assert.equal(completion.result.usage, undefined);
});

test("EOF, incomplete, invalid tools and unsupported media/options cannot become normal stop or trigger regeneration", async () => {
  for (const [Channel, payload] of [[CompletionsChannel, chat_text.replace(frame("[DONE]"), "")], [ResponseChannel, responses_fixture("response.incomplete")], [AnthropicChannel, anthropic_fixture().replace(frame({ type: "message_stop" }), "")]]) {
    let count = 0; const events = await execute(new Channel({ id: "c", api_key: "fixture", fetch: synthetic_fetch(payload, () => count++) }));
    assert.equal(events.at(-1).type, "model_error"); assert.equal(events.some((event) => event.type === "model_finish"), false); assert.equal(count, 1);
  }
  for (const Channel of [CompletionsChannel, ResponseChannel, AnthropicChannel]) {
    let requests = 0;
    const options = { id: "c", api_key: "fixture", fetch: synthetic_fetch(chat_text, () => requests++) };
    if (Channel === CompletionsChannel) {
      for (const parameter of ["max_tokens", "max_completion_tokens"]) {
        await assert.rejects(() => execute(new Channel({ ...options, provider_options: { [parameter]: 100 } })), /Unsupported provider option/);
      }
    }
    await assert.rejects(() => execute(new Channel({ ...options, provider_options: { model: "override" } })), /Unsupported provider option/);
    await assert.rejects(() => execute(new Channel(options), { ...call, messages: [{ role: "user", content: [{ type: "file", media_type: "audio/mpeg", source: { type: "base64", data: "YWJj" } }] }] }));
    assert.equal(requests, 0);
  }
});

test("URL/header policy rejects aliases, private HTTP, credentials, query, fragment and reserved headers", () => {
  for (const base_url of ["http://localhost/v1", "http://127.1/v1", "http://2130706433/v1", "http://0x7f000001/v1", "http://192.168.1.1/v1", "https://u:p@example.com/v1", "https://example.com/v1?x=1", "https://example.com/v1#x"]) assert.throws(() => new CompletionsChannel({ id: "c", api_key: "fixture", base_url, allow_loopback_http: true }));
  for (const name of ["Authorization", "X-Api-Key", "Host", "Connection", "Content-Length", "Proxy-Authorization"]) assert.throws(() => new ResponseChannel({ id: "r", api_key: "fixture", headers: { [name]: "bad" } }));
  assert.throws(() => new AnthropicChannel({ id: "a", api_key: "fixture", headers: { Custom: "bad\r\nheader" } }));
});

test("Node loopback performs real direct HTTP with preserved prefix and refuses redirect without forwarding credentials", async () => {
  for (const hostname of ["127.0.0.1", "::1"]) {
    let count = 0;
    const server = createServer((req, res) => {
      count++; assert.equal(req.headers.authorization, "Bearer fixture");
      if (req.url === "/redirect/chat/completions") { res.writeHead(307, { location: "http://192.0.2.1/unreachable" }); res.end(); return; }
      assert.equal(req.url, "/prefix/v1/chat/completions"); res.writeHead(200, { "content-type": "text/event-stream" }); res.end(chat_text);
    });
    server.listen(0, hostname); await once(server, "listening");
    const address = hostname === "::1" ? "[::1]" : hostname; const base = `http://${address}:${server.address().port}`;
    const old_proxy = process.env.HTTP_PROXY; process.env.HTTP_PROXY = "http://192.0.2.1:9";
    try {
      const events = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", base_url: `${base}/prefix/v1`, allow_loopback_http: true })); assert.equal(events.at(-1).type, "model_finish");
      await assert.rejects(() => execute(new CompletionsChannel({ id: "c", api_key: "fixture", base_url: `${base}/redirect`, allow_loopback_http: true })));
      assert.equal(count, 2);
    } finally { if (old_proxy === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = old_proxy; server.close(); await once(server, "close"); }
  }
});

test("cancel aborts an open upstream connection; thrown fetch secrets never enter public errors", async () => {
  let upstream_signal; let cancelled = false;
  const channel = new ResponseChannel({ id: "r", api_key: "fixture-secret", fetch: async (_url, init) => { upstream_signal = init.signal; return new Response(new ReadableStream({ cancel() { cancelled = true; } })); } });
  const definition = channel.model({ id: "m", name: "M", upstream_model: "p" }); const result = await definition.runtime.stream(ctx, call);
  const reader = result.stream.getReader(); await reader.read(); await reader.cancel(); assert.equal(upstream_signal.aborted, true); assert.equal(cancelled, true);
  await assert.rejects(() => execute(new CompletionsChannel({ id: "c", api_key: "fixture-secret", fetch: async () => { throw new Error("fixture-secret"); } })), (error) => !error.message.includes("fixture-secret"));
});

test("pull demand bounds upstream consumption, and cancel releases a pending read", async () => {
  let pulls = 0; let released = false;
  const payload = new TextEncoder().encode(frame({ choices: [{ delta: { content: "x" } }] }));
  const channel = new CompletionsChannel({ id: "c", api_key: "fixture", fetch: async () => new Response(new ReadableStream({
    pull(controller) { pulls++; controller.enqueue(payload); }, cancel() { released = true; },
  }, { highWaterMark: 0 })) });
  const definition = channel.model({ id: "m", name: "M", upstream_model: "p" });
  const result = await definition.runtime.stream(ctx, call);
  await new Promise((resolve) => setImmediate(resolve)); assert.equal(pulls, 0);
  const reader = result.stream.getReader(); assert.equal((await reader.read()).value.type, "model_start");
  assert.equal(pulls, 0); assert.equal((await reader.read()).value.type, "text_start");
  const at_pause = pulls; await new Promise((resolve) => setImmediate(resolve)); assert.equal(pulls, at_pause);
  await reader.cancel(); assert.equal(released, true);
});

test("strict UTF-8, frame/cumulative limits, unsafe raw paths and local request identity", async () => {
  for (const base_url of ["https://gateway.invalid/root/../v1", "https://gateway.invalid/%2e%2e/v1", "https://gateway.invalid/root%2fv1", "https://gateway.invalid/root%255cv1", "https://gateway.invalid/root\\v1"]) assert.throws(() => new ResponseChannel({ id: "r", api_key: "fixture", base_url }));
  for (const bytes of [new Uint8Array([100, 97, 116, 97, 58, 32, 0xff, 10, 10]), new TextEncoder().encode("data: " + "x".repeat(1024 * 1024 + 10)), new Uint8Array(16 * 1024 * 1024 + 1)]) {
    const events = await execute(new CompletionsChannel({ id: "c", api_key: "fixture", fetch: async () => new Response(ReadableStream.from([bytes])) }));
    assert.equal(events.at(-1).type, "model_error"); assert.equal(events.at(-1).error.provider_request_id, undefined);
    assert.match(events[0].request_id, /^local_/);
  }
});

test("Responses incremental text/summary parts close once and unsupported output is rejected", async () => {
  const reasoning = { id: "rs", type: "reasoning", summary: [{ type: "summary_text", text: "summary" }], encrypted_content: "opaque" };
  const message = { id: "msg", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "hello", annotations: [] }] };
  const payload = [
    { type: "response.output_item.added", output_index: 0, item: { id: "rs", type: "reasoning", summary: [] } },
    { type: "response.reasoning_summary_part.added", output_index: 0, summary_index: 0, part: { type: "summary_text", text: "" } },
    { type: "response.reasoning_summary_text.delta", output_index: 0, summary_index: 0, delta: "summary" },
    { type: "response.output_item.done", output_index: 0, item: reasoning },
    { type: "response.output_item.added", output_index: 1, item: { id: "msg", type: "message", role: "assistant", content: [] } },
    { type: "response.content_part.added", output_index: 1, content_index: 0, part: { type: "output_text", text: "" } },
    { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: "hel" },
    { type: "response.output_text.delta", output_index: 1, content_index: 0, delta: "lo" },
    { type: "response.output_text.done", output_index: 1, content_index: 0, text: "hello" },
    { type: "response.content_part.done", output_index: 1, content_index: 0, part: message.content[0] },
    { type: "response.output_item.done", output_index: 1, item: message },
    { type: "response.completed", response: { status: "completed" } },
  ].map(frame).join("");
  const events = await execute(new ResponseChannel({ id: "r", api_key: "fixture", fetch: synthetic_fetch(payload) }));
  assert.equal(events.filter((event) => event.type === "text_delta").map((event) => event.delta).join(""), "hello");
  assert.equal(events.filter((event) => event.type === "reasoning_delta").map((event) => event.delta).join(""), "summary");
  assert.equal(events.filter((event) => event.type === "text_finish").length, 1); assert.equal(events.at(-1).finish_reason, "stop");
});
