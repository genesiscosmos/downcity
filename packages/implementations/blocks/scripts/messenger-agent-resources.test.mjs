/** Messenger 准入隔离回归：通过可控 await 验证路由提交与删除不能交错，不连接任何外部平台。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { MessengerAgentResources } from "../bin/messenger/runtime/MessengerAgentResources.js";

async function fixture(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "messenger-agent-gate-"));
  try {
    let agents = [{ id: "target", name: "Target", description: "internal" }];
    const context = { storage: { path: root }, config: { get: () => ({}) } };
    const owner = new MessengerAgentResources(context, { list: async () => agents }, () => []);
    assert.deepEqual(await owner.list_agents(), [{ agent_id: "target", name: "Target" }]);
    await run({ owner, context, remove_target: () => { agents = []; } });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test("route awaiting Session creation prevents guard without stopping the admitted work", async () => fixture(async ({ owner }) => {
  let finish;
  let entered;
  const entry = new Promise(resolve => { entered = resolve; });
  const pending = owner.with_agent("target", async () => { entered(); await new Promise(resolve => { finish = resolve; }); return "committed"; });
  await entry;
  assert.equal((await owner.inspect("target")).some(finding => finding.kind === "messenger_admission"), true);
  await assert.rejects(owner.guard("target"), /resource_busy/);
  finish();
  assert.equal(await pending, "committed");
  assert.deepEqual(await owner.inspect("target"), []);
}));

test("held guard rejects new route admission and synchronous completion enqueue", async () => fixture(async ({ owner }) => {
  const release = await owner.guard("target");
  let wrote = false;
  await assert.rejects(owner.with_agent("target", async () => { wrote = true; }), /resource_busy/);
  assert.throws(() => owner.assert_available("target"), /resource_busy/);
  assert.equal(wrote, false);
  release(); release();
  assert.equal(await owner.with_agent("target", async () => 42), 42);
}));

test("stale selected Agent is revalidated inside admission after deletion", async () => fixture(async ({ owner, remove_target }) => {
  remove_target();
  let wrote = false;
  await assert.rejects(owner.with_agent("target", async () => { wrote = true; }), /Agent not found/);
  assert.equal(wrote, false);
  const release = await owner.guard("target");
  release();
}));
