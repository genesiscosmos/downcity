/** opaque / signed reasoning 从流写入、Part存储到模型历史续接的跨层回归。 */
import assert from "node:assert/strict";
import test from "node:test";
import { SessionAgentMessageWriter } from "../bin/session/messages/SessionAgentMessageWriter.js";
import { run_model_step } from "../bin/model/ModelStepRunner.js";
import { encode_session_message_row, encode_session_part_row, decode_session_message } from "../bin/session/storage/SessionStorageCodec.js";
import { session_messages_to_model_messages } from "../bin/model/messages/SessionModelMessages.js";

const opaque = { protocol: "openai_responses", value: { id: "rs", type: "reasoning", summary: [], encrypted_content: "opaque" } };
const redacted = { protocol: "anthropic_messages", value: { type: "redacted_thinking", data: "redacted" } };
const signed = { protocol: "anthropic_messages", value: { type: "thinking", thinking: "visible", signature: "signature" } };
const gemini = { protocol: "google_gemini", value: { kind: "gemini_parts", parts: [{ text: "", thoughtSignature: "empty-signed" }, { thoughtSignature: "late-signed" }], calls: [] } };
const tool_metadata = { protocol: "openai_responses", value: { type: "function_call", id: "fc", status: "completed" } };
const message_fixture = () => ({ message_id: "message", session_id: "session", turn_id: "turn", sequence: 1, revision: 1, role: "agent", state: "streaming", stable_part_sequence: 0, created_at: 1, updated_at: 1, parts: [] });

test("canonical Writer and Part codec preserve empty opaque reasoning and tool metadata", async () => {
  for (const metadata of [opaque, redacted, signed, gemini]) {
    let message = message_fixture();
    const writer = new SessionAgentMessageWriter({ message_id: message.message_id, cache: { get: () => message }, state: {
      project_part: (_id, part) => { const parts = [...message.parts]; const index = parts.findIndex((item) => item.part_id === part.part_id); if (index < 0) parts.push(part); else parts[index] = part; message = { ...message, parts }; },
      project_delta: (_id, part_id, kind, delta) => { message = { ...message, parts: message.parts.map((part) => part.part_id !== part_id ? part : { ...part, ...(kind === "tool_input" ? { input_text: (part.input_text ?? "") + delta } : { text: part.text + delta }) }) }; },
    } });
    await writer.begin_step("step");
    const text = metadata === signed ? "visible" : "";
    for (const event of [
      { type: "reasoning_start", content_id: "r" },
      ...(text ? [{ type: "reasoning_delta", content_id: "r", delta: text }] : []),
      { type: "reasoning_finish", content_id: "r", provider_metadata: metadata, ...(metadata === signed ? { signature: "signature" } : {}) },
      { type: "tool_call_start", content_id: "t", tool_call_id: "call", tool_name: "lookup" },
      { type: "tool_call_delta", content_id: "t", input_delta: "{}" },
      { type: "tool_call_finish", content_id: "t", input: {}, provider_metadata: tool_metadata },
    ]) await writer.apply_model_event(event);
    const restored = decode_session_message(encode_session_message_row(message), message.parts.map((part) => encode_session_part_row(message, part)), message.session_id);
    assert.deepEqual(restored.parts[0].provider_metadata, metadata); assert.deepEqual(restored.parts[1].provider_metadata, tool_metadata);
    const history = await session_messages_to_model_messages([restored]);
    assert.equal(history[0].content[0].type, "reasoning"); assert.equal(history[0].content[0].text, text);
    assert.deepEqual(history[0].content[0].provider_metadata, metadata); assert.deepEqual(history[0].content[1].provider_metadata, tool_metadata);
    if (metadata === signed) assert.equal(history[0].content[0].signature, "signature");
  }
});

test("incomplete Gemini tool input is persisted as failure and never dispatched", async () => {
  let executions = 0;
  const events = [
    { type: "model_start", request_id: "request", model_id: "fixture" },
    { type: "tool_call_start", content_id: "tool", tool_call_id: "gemini-incomplete", tool_name: "lookup" },
    { type: "tool_call_delta", content_id: "tool", input_delta: '{"q":"partial"}' },
    { type: "tool_call_finish", content_id: "tool", input: { q: "partial" }, input_error: "Gemini tool call was not completed with STOP" },
    { type: "model_finish", finish_reason: "length" },
  ];
  const result = await run_model_step({ model: { id: "fixture", stream: async () => ReadableStream.from(events) }, system: [], messages: [],
    call: { messages: [{ role: "user", content: [{ type: "text", text: "lookup" }] }] },
    tools: { lookup: { execute: async () => { executions++; return {}; } } }, abort_signal: new AbortController().signal });
  assert.equal(executions, 0);
  assert.equal(result.step_result.tool_results[0].success, false);
});

test("Step collector retains opaque continuation without usage and keeps content order", async () => {
  const events = [
    { type: "model_start", request_id: "request", model_id: "fixture" },
    { type: "reasoning_start", content_id: "r" },
    { type: "reasoning_finish", content_id: "r", provider_metadata: opaque },
    { type: "text_start", content_id: "text" }, { type: "text_delta", content_id: "text", delta: "answer" }, { type: "text_finish", content_id: "text" },
    { type: "model_finish", finish_reason: "stop" },
  ];
  const result = await run_model_step({ model: { id: "fixture", stream: async () => ReadableStream.from(events) }, system: [], messages: [], tools: {}, abort_signal: new AbortController().signal });
  assert.equal(result.step_result.usage, undefined); assert.deepEqual(result.assistant_parts.map((part) => part.type), ["reasoning", "text"]); assert.deepEqual(result.assistant_parts[0].provider_metadata, opaque);
});
