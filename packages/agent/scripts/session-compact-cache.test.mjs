/** Compact 的缓存前缀、候选发布与失败边界，使用本地模型及内存派生存储。 */
import test from "node:test";
import assert from "node:assert/strict";
import { compact_summary } from "./helpers/CompactSummary.mjs";
import { create_result_ref } from "../bin/model/results/ResultReference.js";
import { MockModelClient } from "./ModelClientMock.mjs";
import { compact_context } from "../bin/session/input/composer/ContextCompaction.js";
import { ContextCooldown } from "../bin/session/input/composer/ContextPlan.js";
import { project_context } from "../bin/session/input/composer/ContextProjection.js";
import { is_context_pressured } from "../bin/session/runner/ContextPressure.js";
import { provider_cache_diagnostic, RequestPrefixTracker } from "../bin/session/runner/RequestCache.js";

function fixture(generate) {
  const writes = [], events = [], calls = [];
  const model = new MockModelClient({ id: "local", generate: call => {
    calls.push(call);
    return generate(calls.length);
  } });
  const history = Array.from({ length: 9 }, (_, index) => ({ role: "user", sequence: index + 1,
    message_id: `m${index}`, parts: [{ type: "text", sequence: 1, part_id: `p${index}`, text: `${index}:` + "文".repeat(2000) }],
  }));
  const input = {
    history, model, context_window: 100_000, trigger: "usage_pressure", session: {}, checkpoint_guard: {},
    derived: { read_checkpoint: async () => null, insert_checkpoint: async row => writes.push(row) },
    request_snapshot: { base: { system: [], messages: [], tools: {}, model, context_window: 30_000 }, fragments: [], cooldown: new ContextCooldown() },
    on_compaction_diagnostic: event => events.push({ ...event }),
  };
  return { input, writes, events, calls, run: () => compact_context(input, "adaptive_part") };
}

test("动态参考变化和追加消息不改写摘要引用或已有原文；缓存计量区分缺失和零", async () => {
  const { input } = fixture();
  // 大于当前披露阈值的旧结果也必须逐字沿用其首次披露，不因新消息而折叠。
  const output = { value: "x".repeat(12_000) };
  const result_ref = create_result_ref({ session_id: "a4aaa5a0-0741-4679-bfe6-cf2b86fe4ced", message_id: "m2",
    message_sequence: 3, part_id: "tool:abc", category: "work" }, output);
  input.history[2] = { role: "agent", message_id: "m2", sequence: 3, state: "done", stable_part_sequence: 1,
    parts: [{ type: "tool", part_id: "tool:abc", tool_call_id: "abc", tool_name: "read", sequence: 1, step_id: "step",
      input: { file: "hello" }, output, model_output: output, disclosure_version: 1, result_ref, state: "completed" }] };
  const checkpoint = { through_message_sequence: 1, through_part_sequence: 1, summary: compact_summary,
    retained: [{ kind: "runtime", turn_id: "t1", id: "abc", text: "runtime fact" }] };
  const project = async (count, content) => project_context(input.history.slice(0, count), checkpoint, undefined, undefined,
    [{ source_block: "demo", name: "state", content }]);
  const first = await project(3, "first");
  const second = await project(4, "second");
  assert.deepEqual(first.context_system_blocks, second.context_system_blocks);
  assert.deepEqual(first.messages.slice(0, -1), second.messages.slice(0, -2));
  const result = first.messages.flatMap(m => m.content).find(part => part.type === "tool_result");
  assert.deepEqual(result.content[0].value, output);
  assert.match(first.messages[0].content[0].text, /"kind":"runtime"/);
  const tracker = new RequestPrefixTracker();
  const context = { derived: true, derivation_id: "checkpoint-1" };
  tracker.observe(context, first, "demo");
  const next = tracker.observe(context, second, "demo");
  assert.equal(next.local_common_message_bytes, first.messages.slice(0, -1).reduce((n, m) => n + Buffer.byteLength(JSON.stringify(m)), 0));
  assert.equal(next.prefix_request_count, 2);
  assert.equal(tracker.observe({ ...context, derivation_id: "next" }, second, "demo").previous_prefix_request_count, 2);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20 }).cache_hit_ratio, undefined);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20, cached_input_tokens: 0 }).cache_hit_ratio, 0);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20, cached_input_tokens: 16, cache_write_tokens: 2 }).cache_hit_ratio, 0.8);
  assert.equal(is_context_pressured(0.86, 0.8), false);
  assert.equal(is_context_pressured(0.86, 0), true);
});

test("缩批后暂存，达标才写一次；中途失败、取消和无收益均不写入", async () => {
  const success = fixture(n => ({ text: compact_summary, finishReason: n === 1 ? "length" : "stop" }));
  assert.equal(await success.run(), true);
  assert.equal(success.writes.length, 1);
  assert.ok(success.events.some(event => event.phase === "staged"));
  const final = success.events.at(-1);
  assert.ok(final.post_compaction_estimated_tokens <= final.target_input_tokens);
  assert.ok(final.through_message_sequence < 8);
  const malformed = fixture(n => ({ text: n === 3 ? "broken" : compact_summary, finishReason: n === 1 ? "length" : "stop" }));
  await assert.rejects(malformed.run(), /Invalid structured/);
  assert.equal(malformed.writes.length, 0);
  const controller = new AbortController();
  const cancelled = fixture(() => { controller.abort(); return { text: compact_summary }; });
  cancelled.input.abort_signal = controller.signal;
  await assert.rejects(cancelled.run());
  assert.equal(cancelled.writes.length, 0);
  const oversized = fixture(() => ({ text: compact_summary + "文".repeat(7000) }));
  assert.equal(await oversized.run(), false);
  assert.equal(await oversized.run(), false);
  assert.equal(oversized.events.at(-1).thrashing_count, 1);
  assert.equal(oversized.writes.length, 0);
  assert.equal(oversized.calls.length, 1);
});

test("写入冲突不得触发模型重试", async () => {
  const f = fixture(() => ({ text: compact_summary }));
  f.input.derived.insert_checkpoint = async () => { throw new Error("history_conflict"); };
  await assert.rejects(f.run(), /history_conflict/);
  assert.equal(f.calls.length, 1);
});
