/** Session 独立模型选择的持久化与 Fork 回归。 */
import assert from "node:assert/strict";
import test from "node:test";
import { compact_summary } from "./helpers/CompactSummary.mjs";
import { Agent, local_user_prompt_actor as user } from "../bin/index.js";

/** 返回稳定模型身份与可读取的本地流。 */
function model_client(id, binding_id = "account-a") {
  return { id, binding_id, model_reference: { downtown: "test", id },
    stream: async () => new ReadableStream({ start(controller) {
      controller.enqueue({ type: "model_start", request_id: id, model_id: id });
      controller.enqueue({ type: "text_start", content_id: id });
      controller.enqueue({ type: "text_delta", content_id: id, delta: id });
      controller.enqueue({ type: "text_finish", content_id: id });
      controller.enqueue({ type: "model_usage", usage: { input_tokens: 1, output_tokens: 1 } });
      controller.enqueue({ type: "model_finish", finish_reason: "stop" });
      controller.close();
    } }) };
}

test("Session 独立选模、Fork 与恢复保留同一 ModelConfig", async () => {
  const agent = new Agent({ id: `session-model-${Math.random().toString(36).slice(2)}`,
    model: model_client("default"), resolve_model: reference => model_client(reference.id) });
  try {
    const selected = await agent.sessions.create();
    const untouched = await agent.sessions.create();
    await selected.set({ model: { source: "custom@test", params: { reasoning_effort: "high" } }, context_window: 272_000 });
    assert.equal(selected.get("model").id, "custom");
    assert.equal(selected.get("model_config").params?.reasoning_effort, "high");
    assert.equal(selected.get("context_window"), 272_000);
    assert.equal(untouched.get("context_window"), undefined);
    assert.equal(untouched.get("model").id, "default");
    const forked = await selected.fork();
    assert.equal(forked.get("context_window"), 272_000);
    assert.deepEqual(forked.get("model_config"), selected.get("model_config"));
    const session_id = selected.id;
    assert.equal(agent.sessions.release(session_id), true);
    const restored = await agent.sessions.get(session_id);
    assert.deepEqual(restored.get("model_config"), selected.get("model_config"));
    await restored.get("model").stream({ messages: [] });
    assert.equal(restored.get("context_window"), 272_000);
    await restored.set({ model: { source: "@agent" } });
    assert.equal(restored.get("model").id, "default");
    assert.equal(restored.get("context_window"), 272_000);
  } finally { await agent.dispose(); }
});

test("窗口独立于选模，切换小模型只收紧有效窗口，清除后恢复自动", async () => {
  const model = { ...model_client("default"), context_window: 1_000_000 };
  const agent = new Agent({ id: `window-${crypto.randomUUID()}`, model,
    resolve_model: ({ id }) => ({ ...model_client(id), context_window: id === "small" ? 128_000 : undefined }) });
  try {
    const session = await agent.sessions.create();
    const check = async expected => {
      const result = await (await session.prompt({ actor: user, query: "继续" })).finished;
      assert.equal(result.success, true, String(result.error));
      assert.equal((await session.status()).context_usage.context_window, expected);
    };
    assert.equal(session.get("context_window"), undefined);
    await assert.rejects(session.set({ model: { source: "@agent", params: { context_window: 123 } } }), /model_params_invalid/);
    for (const context_window of [0, -1, 1.5, "272000", Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(session.set({ model: { source: "small@test" }, context_window }), /session_context_window_invalid/);
    }
    assert.equal(session.get("model"), model);
    await Promise.all([session.set({ context_window: 272_000 }), session.set({ model: { source: "small@test" } })]);
    await check(128_000);
    assert.equal(session.get("context_window"), 272_000);
    await session.set({ model: { source: "unknown@test" } });
    await check(272_000);
    await session.set({ model: { source: "@agent" } });
    assert.equal(session.get("model_context_window"), 1_000_000);
    await check(272_000);
    await session.set({ context_window: null });
    await check(1_000_000);
    assert.equal(agent.sessions.release(session.id), true);
    assert.equal((await agent.sessions.get(session.id)).get("context_window"), undefined);
  } finally { await agent.dispose(); }
});

test("修改窗口不会更换模型或改变当前 Turn，跟随 Agent 的会话可单独保存窗口", async () => {
  const base = model_client("default");
  let session;
  const model = { ...base, context_window: 1_000_000, async stream(call) {
    if (!session.get("context_window")) await session.set({ context_window: 272_000 });
    return base.stream(call);
  } };
  const agent = new Agent({ id: `snapshot-${crypto.randomUUID()}`, model });
  try {
    session = await agent.sessions.create();
    await session.rename("快照测试");
    const result = await (await session.prompt({ actor: user, query: "开始" })).finished;
    assert.equal(result.success, true, String(result.error));
    assert.equal((await session.status()).context_usage.context_window, 1_000_000);
    assert.equal(session.get("model"), model);
    assert.equal((await session.fork()).get("context_window"), 272_000);
    assert.equal(agent.sessions.release(session.id), true);
    session = await agent.sessions.get(session.id);
    assert.equal(session.get("context_window"), 272_000);
  } finally { await agent.dispose(); }
});

test("没有可压缩历史且请求超出预算时，拒绝发送普通请求", async () => {
  let calls = 0;
  const model = { ...model_client("default"), context_window: 1_000_000, stream() { calls++; throw new Error("unexpected request"); } };
  const agent = new Agent({ id: `blocked-${crypto.randomUUID()}`, model });
  try {
    const session = await agent.sessions.create();
    await session.rename("预算测试");
    await session.set({ context_window: 32_000 });
    const result = await (await session.prompt({ actor: user, query: "文".repeat(40_000) })).finished;
    assert.equal(result.success, false);
    assert.equal(calls, 0);
  } finally { await agent.dispose(); }
});

/** 同一批稳定历史能否一次压缩取决于摘要模型的容量；普通请求始终受 272K 限制。 */
for (const [count, length, capacity, summaries] of [
  [1, 600_000, 1_000_000, 1], [6, 100_000, 1_000_000, 1],
  [8, 95_000, 1_000_000, 1], [8, 95_000, 400_000, 3],
]) {
  test(`${count} × ${length} 历史切换到 272K 后先压缩 ${summaries} 次，再发送普通请求`, async () => {
    const calls = [];
    const base = model_client("default");
    const model = { ...base, context_window: 1_000_000, stream(call) {
      calls.push(call);
      if (call.messages[0]?.content[0]?.text?.includes("context summarization assistant")) {
        return model_client(compact_summary).stream(call);
      }
      return base.stream(call);
    } };
    const agent = new Agent({ id: `compact-${crypto.randomUUID()}`, model,
      resolve_model: ({ id }) => ({ ...model, id, model_reference: { downtown: "test", id }, context_window: capacity }),
    });
    try {
      const session = await agent.sessions.create();
      await session.rename("长历史测试");
      const send = async query => {
        const result = await (await session.prompt({ actor: user, query })).finished;
        assert.equal(result.success, true, String(result.error));
      };
      for (let index = 0; index < count; index++) await send(`${index}${"文".repeat(length)}`);
      await session.set({ context_window: 272_000, model: { source: "selected@test" } });
      calls.length = 0;
      await send("继续");
      assert.equal(session.get("context_window"), 272_000);
      assert.equal(session.get("model_context_window"), capacity);
      assert.equal((await session.status()).context_usage.context_window, 272_000);
      assert.equal(calls.length, summaries + 1);
      const messages = calls.map(call => JSON.stringify(call.messages));
      assert.ok(messages[0].length > 272_000);
      for (const [index, summary] of messages.slice(0, -1).entries()) {
        assert.match(summary, /context summarization assistant/);
        assert.ok(summary.length < capacity * 0.95 - 4000);
        if (index) assert.match(summary, /previous-summary/);
      }
      assert.match(messages.at(-1), /session-context-summary/);
      assert.match(messages.at(-1), /继续/);
      assert.match(messages.at(-1), /Earlier text omitted/);
      if (count > 1) {
        // 近期原文完整留在普通请求，不能仅在引用区出现，也不应被发送给摘要模型。
        for (let index = 0; index < count - 1; index++) {
          const original = `${index}${"文".repeat(length)}`;
          const occurrences = messages.slice(0, -1).filter(text => text.includes(original));
          assert.equal(occurrences.length, 1, `batch coverage: ${index}`);
        }
        const recent = `${count - 1}${"文".repeat(length)}`;
        assert.equal(messages.some(text => text.includes(recent)), true);
        // 在更低目标水位下，最新稳定用户消息可能参与摘要；只要求它仍然出现在最终请求中。
      }
      assert.ok(messages.at(-1).length < 250_208);
      for (const call of calls) assert.equal(call.context_window, undefined);
    } finally { await agent.dispose(); }
  });
}
