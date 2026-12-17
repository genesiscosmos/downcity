/** Session 独立模型选择的持久化与 Fork 回归。 */
import assert from "node:assert/strict";
import test from "node:test";
import { Agent } from "../bin/index.js";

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
    await selected.set({ model: { source: "custom@test", params: { reasoning_effort: "high" } } });
    assert.equal(selected.get("model").id, "custom");
    assert.equal(selected.get("model_config").params?.reasoning_effort, "high");
    assert.equal(untouched.get("model").id, "default");
    const forked = await selected.fork();
    assert.deepEqual(forked.get("model_config"), selected.get("model_config"));
    const session_id = selected.id;
    assert.equal(agent.sessions.release(session_id), true);
    const restored = await agent.sessions.get(session_id);
    assert.deepEqual(restored.get("model_config"), selected.get("model_config"));
    await restored.set({ model: { source: "@agent" } });
    assert.equal(restored.get("model").id, "default");
  } finally { await agent.dispose(); }
});
