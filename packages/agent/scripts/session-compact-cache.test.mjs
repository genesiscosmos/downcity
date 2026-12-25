/** Compact 的缓存前缀、候选发布与失败边界，使用本地模型及内存派生存储。 */
import test from "node:test";
import assert from "node:assert/strict";
import { compact_summary } from "./helpers/CompactSummary.mjs";
import { create_result_ref } from "../bin/model/results/ResultReference.js";
import { MockModelClient } from "./ModelClientMock.mjs";
import { ContextManager } from "../bin/session/context/ContextManager.js";
import { DefaultSessionComposer } from "../bin/session/input/composer/DefaultSessionComposer.js";
import { project_context } from "../bin/session/context/projection/ContextProjection.js";
import { measure_request, fit_request } from "../bin/session/context/ContextBudget.js";
import { compaction_limits, evaluate_candidate } from "../bin/session/context/ContextPolicy.js";
import { provider_cache_diagnostic } from "../bin/session/context/measurement/CacheMetrics.js";
import { RequestPrefixTracker } from "../bin/session/context/measurement/RequestPrefix.js";

function fixture(generate) {
  const writes = [], events = [], calls = [];
  const model = new MockModelClient({ id: "local", context_window: 100_000, generate: call => {
    calls.push(call);
    return generate(calls.length);
  } });
  const history = Array.from({ length: 9 }, (_, index) => ({ role: "user", sequence: index + 1,
    message_id: `m${index}`, parts: [{ type: "text", sequence: 1, part_id: `p${index}`, text: `${index}:` + "文".repeat(2000) }],
  }));
  const input = {
    history, model, trigger: "usage_pressure", session: {},
    derived: { read_checkpoint_guard: async () => ({}), read_checkpoint: async () => null, insert_checkpoint: async row => writes.push(row) },
    request_snapshot: { base: { system: [], messages: [], tools: {}, model, context_window: 30_000 }, fragments: [] },
    on_compaction_diagnostic: event => events.push({ ...event }),
  };
  const manager = new ContextManager(new DefaultSessionComposer(), {}, {
    identity: () => input.session, assert_model: async () => {}, request_snapshot: async () => input.request_snapshot,
  }, { derived_store: () => input.derived, list_messages: async () => input.history });
  const run = () => manager.compact("action", {
    model, context_window: input.request_snapshot.base.context_window, lifecycle: { abort_signal: input.abort_signal },
  }, { trigger: input.trigger, on_compaction_diagnostic: input.on_compaction_diagnostic });
  return { input, writes, events, calls, run };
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
  const step = { model: { id: "demo" }, context_diagnostics: { ...context, trailing_block_context: first.trailing_block_context } };
  tracker.observe(step, first);
  const next = tracker.observe(step, second);
  assert.equal(next.local_common_message_bytes, first.messages.slice(0, -1).reduce((n, m) => n + Buffer.byteLength(JSON.stringify(m)), 0));
  assert.equal(next.prefix_request_count, 2);
  assert.equal(tracker.observe({ ...step, context_diagnostics: { ...context, derivation_id: "next" } }, second).previous_prefix_request_count, 2);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20 }).cache_hit_ratio, undefined);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20, cached_input_tokens: 0 }).cache_hit_ratio, 0);
  assert.equal(provider_cache_diagnostic({ input_tokens: 20, cached_input_tokens: 16, cache_write_tokens: 2 }).cache_hit_ratio, 0.8);
});

test("35% 仅选区，正常发布含 40% 边界；强制恢复同时检查收益和预算", () => {
  for (const trigger of ["manual", "usage_pressure"]) {
    const limits = compaction_limits(trigger, 245000, 250208);
    assert.equal(limits.target, 87572);
    assert.equal(evaluate_candidate(limits, 100083), "publish");
    assert.equal(evaluate_candidate(limits, 100084), "above_normal_limit");
    assert.equal(evaluate_candidate(compaction_limits(trigger, 20000, 250208), 20000), "insufficient_savings");
  }
  for (const trigger of ["request_budget", "provider_context_limit"]) {
    const limits = compaction_limits(trigger, 260000, 250208);
    assert.equal(evaluate_candidate(limits, 247000), "publish");
    assert.equal(evaluate_candidate(limits, 247001), "insufficient_savings");
    assert.equal(evaluate_candidate(compaction_limits(trigger, 536963, 250208), 250209), "candidate_over_budget");
  }
});

test("保护尾部过大时直接返回规划原因，硬恢复保留阻塞详情", async () => {
  const f = fixture(() => assert.fail("不应调用模型"));
  f.input.history.at(-1).parts[0].text = "新".repeat(21000);
  const skipped = await f.run();
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.reason, "protected_tail_over_limit");
  assert.equal(f.events.at(-1).reason, "protected_tail_over_limit");
  f.input.trigger = "request_budget";
  await assert.rejects(f.run(), /protected_tail_over_limit/);
  assert.equal(f.writes.length, 0);
});

test("基线只覆盖同代稳定输入；工具、系统、历史变化和未提交尝试自动回退", async () => {
  const tracker = new RequestPrefixTracker();
  const msg = (text, role = "user") => ({ role, content: [{ type: "text", text }] });
  const tail = msg("临时参考".repeat(500));
  const stable = [msg("system", "system"), msg("history")];
  const step = { model: { id: "a" }, context_window: 272000, messages: [],
    context_diagnostics: { derived: false, trailing_block_context: true } };
  const call = { messages: [...stable, tail], tools: [] };
  const measure = (messages, changes = {}) => measure_request({ ...step, call: { ...call, messages }, ...changes }, tracker);
  tracker.observe(step, call);
  tracker.commit({ input_tokens: 170000, cached_input_tokens: 160000, output_tokens: 4000 });
  const added = msg("新".repeat(500), "assistant");
  const next = [...stable, added, tail];
  const d = measure(next);
  assert.equal(d.estimate_source, "provider_incremental");
  assert.equal(d.estimated_input_tokens, 170000 + d.incremental_input_tokens);
  assert.ok(d.incremental_input_tokens >= 500 && d.incremental_input_tokens < 600);
  assert.ok(measure([...stable, added, msg("变".repeat(1000))]).estimated_input_tokens >= d.estimated_input_tokens + 1000);
  for (const changed of [
    measure([msg("new", "system"), stable[1], tail]), measure([stable[0], msg("edited"), tail]),
    measure(next, { call: { ...call, tools: [{ name: "new" }] } }), measure(next, { model: { id: "a" } }),
    measure(next, { context_window: 128000 }), measure(next, { context_diagnostics: { derived: true, derivation_id: "next" } }),
    measure(next, { context_diagnostics: undefined }),
  ]) assert.equal(changed.estimate_source, "local_full");
  tracker.observe(step, call);
  assert.equal(measure(next).estimate_source, "local_full");
  tracker.commit({ output_tokens: 100 });
  assert.equal(measure(next).estimate_source, "local_full");
  tracker.commit({ input_tokens: 250000 });
  await assert.rejects(fit_request({ prefix_tracker: tracker, signal: new AbortController().signal,
    resolve: async () => ({ ...step, call: { ...call, messages: next } }), advance: async () => false,
    report: async diagnostic => assert.ok(diagnostic.input_budget_ratio > 1),
  }), /exceeds input budget/);
});

test("缩批后暂存，达标才写一次；中途失败、取消和无收益均不写入", async () => {
  const success = fixture(n => ({ text: compact_summary, finishReason: n === 1 ? "length" : "stop" }));
  const completed = await success.run();
  assert.equal(completed.status, "completed");
  assert.equal(completed.checkpoint_id, success.writes[0].checkpoint_id);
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
  const failed = await oversized.run();
  assert.equal(failed.status, "failed");
  assert.equal(failed.reason, "above_normal_limit");
  assert.equal((await oversized.run()).reason, "cooldown");
  assert.equal(oversized.events.at(-1).thrashing_count, 1);
  assert.equal(oversized.writes.length, 0);
  assert.equal(oversized.calls.length, 1);
});

for (const trigger of ["request_budget", "provider_context_limit", "usage_pressure", "manual"]) {
  test(`272K ${trigger}：略超 35% 规划目标仍提交一次并保留近期原文`, async () => {
    await check_publish(trigger);
  });
}

async function check_publish(trigger) {
  const f = fixture(() => ({ text: compact_summary + "文".repeat(6000) }));
  f.input.trigger = trigger;
  f.input.model.context_window = 1_000_000;
  f.input.request_snapshot.base.context_window = 272_000;
  f.input.history = Array.from({ length: 252 }, (_, i) => ({ role: "user", sequence: i + 1,
    message_id: `history-${i}`, parts: [{ type: "text", sequence: 1, part_id: `text-${i}`, text: `${i}:` + "文".repeat(1000) }],
  }));
  const advanced = await f.run();
  const result = f.events.at(-1);
  assert.ok(result.pre_compaction_estimated_tokens > 250_208);
  assert.equal(result.target_input_tokens, 87_572);
  assert.ok(result.post_compaction_estimated_tokens > result.target_input_tokens);
  assert.ok(result.post_compaction_estimated_tokens <= 250_208 * 0.4);
  assert.deepEqual(advanced, {
    status: "completed", checkpoint_id: f.writes[0].checkpoint_id,
    before: result.pre_compaction_estimated_tokens, after: result.post_compaction_estimated_tokens,
  });
  assert.equal(f.calls.length, 1);
  assert.equal(f.writes.length, 1);
  const projected = await project_context(f.input.history, f.writes[0], undefined, undefined, []);
  const recent = f.input.history.at(-1).parts[0].text;
  assert.ok(JSON.stringify(projected.messages.at(-1)).includes(recent));
  assert.ok(!JSON.stringify(f.calls[0].messages).includes(recent));
  assert.equal(result.regular_input_budget, 250208);
  assert.ok(result.post_compaction_estimated_tokens <= result.publish_limit_tokens);
}

test("硬恢复仍受普通请求预算和至少 5% 收益约束，拒绝时不写入", async () => {
  // 分别构造「已放得下但收益不足」和「收益充足但仍超预算」。
  for (const [old_size, summary_size] of [[6000, 5200], [9300, 6000]]) {
    const f = fixture(() => ({ text: compact_summary + "文".repeat(summary_size) }));
    f.input.trigger = "request_budget";
    f.input.history = f.input.history.slice(0, 2);
    f.input.history[0].parts[0].text = "旧".repeat(old_size);
    f.input.history[1].parts[0].text = "新".repeat(14100);
    await assert.rejects(f.run(), /Candidate input .* exceeds publish limit/);
    const result = f.events.at(-1);
    const before = result.pre_compaction_estimated_tokens;
    const after = result.post_compaction_estimated_tokens;
    assert.ok(before > 19_760);
    assert.equal(after > 19_760, old_size === 9300);
    assert.equal(result.error_code, old_size === 9300 ? "candidate_over_budget" : "insufficient_savings");
    assert.equal(after > before * 0.95, old_size === 6000);
    assert.equal(f.writes.length, 0);
  }
});

test("写入冲突不得触发模型重试", async () => {
  const f = fixture(() => ({ text: compact_summary }));
  f.input.derived.insert_checkpoint = async () => { throw new Error("history_conflict"); };
  await assert.rejects(f.run(), /history_conflict/);
  assert.equal(f.calls.length, 1);
});
