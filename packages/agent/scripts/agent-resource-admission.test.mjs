/** Agent 自有删除门禁回归：内存存储与可控异步记账，不涉及真实 Agent 或宿主。 */
import test from "node:test";
import assert from "node:assert/strict";
import { Agent, local_user_prompt_actor } from "../bin/index.js";
import { MockModelClient } from "./ModelClientMock.mjs";

function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function record() { return { delegation_id: "a".repeat(64), caller: { agent_id: "source", session_id: "caller", turn_id: "turn", execution_id: "execution", tool_call_id: "tool", type: "chat", kind: "conversation" }, work_session_id: "work", workspace_id: "project", query: "fixture", followup: false, execution_state: "pending", delivery_state: "pending", attempt_count: 0, retry_at: 0 }; }

test("guard_idle includes delegation write before any Session exists and stale store cannot write after dispose", async () => {
  const agent = new Agent({ id: "fixture_owner" });
  const entered = deferred();
  const proceed = deferred();
  const storage = agent.resolve_storage();
  const original = storage.files.ensure_directory.bind(storage.files);
  storage.files.ensure_directory = async directory => {
    if (directory === "delegations") { entered.resolve(); await proceed.promise; }
    return await original(directory);
  };
  try {
    const pending = storage.delegations.create(record());
    await entered.promise;
    assert.equal(agent.sessions.has_live_execution(), true);
    assert.throws(() => agent.sessions.guard_idle(), error => error.code === "session_busy");
    proceed.resolve(); await pending;
    const release = agent.sessions.guard_idle();
    await assert.rejects(storage.delegations.create({ ...record(), delegation_id: "b".repeat(64) }), error => error.code === "session_busy");
    await assert.rejects(storage.delegations.cancel_execution("source", "chat", "caller", "turn", "execution"), error => error.code === "session_busy");
    release(); release();
    await agent.dispose();
    await assert.rejects(storage.delegations.create({ ...record(), delegation_id: "c".repeat(64) }), error => error.code === "session_busy");
  } finally { proceed.resolve(); await agent.dispose(); }
});

test("finished model Turn with an in-flight completion callback remains protected without aborting the callback", async () => {
  const entered = deferred();
  const proceed = deferred();
  let completed = false;
  const agent = new Agent({ id: "fixture_completion", model: new MockModelClient({ id: "fixture", generate: async () => ({ text: "done" }) }),
    callbacks: { completed: async () => { entered.resolve(); await proceed.promise; completed = true; } },
  });
  try {
    const session = await agent.sessions.create({ type: "chat", kind: "conversation" });
    const turn = await session.prompt({ actor: local_user_prompt_actor, query: "fixture", request_id: "fixture", callback: { name: "completed", data: {} } });
    await entered.promise;
    await turn.finished;
    assert.equal(agent.sessions.has_live_execution(), true);
    assert.throws(() => agent.sessions.guard_idle(), error => error.code === "session_busy");
    assert.equal(completed, false);
    proceed.resolve();
    await agent.resolve_completions().settle();
    assert.equal(completed, true);
    const release = agent.sessions.guard_idle(); release();
  } finally { proceed.resolve(); await agent.dispose(); }
});

test("explicit recovery publishes bounded headers with original states and never invents delivered", async () => {
  const agent = new Agent({ id: "fixture_legacy_header" });
  try {
    const storage = agent.resolve_storage();
    const delegation = { ...record(), execution_state: "failed", delivery_state: "saved" };
    await storage.files.ensure_directory("delegations");
    await storage.files.write_file_atomically(`delegations/${delegation.delegation_id}.json`, JSON.stringify(delegation));
    await storage.delegations.prepare_lifecycle_evidence();
    const delegated = JSON.parse((await storage.files.read_file(`delegations/${delegation.delegation_id}.json`)).toString("utf8"));
    assert.equal(delegated.lifecycle_header.pending, false);
    assert.equal(delegated.execution_state, "failed");
    assert.equal(delegated.delivery_state, "saved");
    const { createHash } = await import("node:crypto");
    const completion_id = "completion:fixture:turn";
    const completion_path = `completions/${createHash("sha256").update(completion_id).digest("hex")}.json`;
    const completion = { type: "chat", kind: "chat", state: "pending", deliveries: { "missing-handler": { delivered: false, attempt_count: 0, retry_at: 0 } }, event: { completion_id, session_id: "fixture", turn_id: "turn", messages: [] } };
    await storage.files.ensure_directory("completions");
    await storage.files.write_file_atomically(completion_path, JSON.stringify(completion));
    await agent.resolve_completions().resume();
    const projected = JSON.parse((await storage.files.read_file(completion_path)).toString("utf8"));
    assert.equal(projected.lifecycle_header.pending, true);
    assert.equal(projected.state, "pending");
    assert.equal(projected.deliveries["missing-handler"].delivered, false);
  } finally { await agent.dispose(); }
});
