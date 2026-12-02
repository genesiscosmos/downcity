/** 临时 root 的私有管理 socket 回归：客户端超时不会取消删除，原 UUID 可查询/恢复真实提交。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { AgentRepository, ResourceCoordinator, ResourceService, RootLease, ManagementChannel, request_management, MANAGEMENT_VERSION, get_root_identity } from "../bin/local/index.js";

function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

test("timed-out execute continues to commit and result lookup never resubmits deletion", async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-disconnect-"));
  const lease = RootLease.acquire_write(root);
  const agents = new AgentRepository(root);
  agents.create({ agent_id: "fixture", name: "Fixture" });
  const entered = deferred();
  const proceed = deferred();
  const completed = deferred();
  const service = new ResourceService({ root_path: root, agents, coordinator: new ResourceCoordinator(), immutable: false, workspaces: null,
    agent_references: async () => [], agent_deletion_owners: [{ id: "fixture", inspect: async () => [] }],
    host: { city: { agents: { get: () => null } }, release_agent: async () => { entered.resolve(); await proceed.promise; }, invalidate: () => {} },
  });
  const state = { owner: "cli", pid: process.pid, instance_id: randomUUID(), started_at: new Date().toISOString(), state: "ready", management_version: MANAGEMENT_VERSION, root_identity: get_root_identity(root) };
  let channel;
  try {
    try {
      channel = await ManagementChannel.listen(root, state, { capabilities: service.capabilities, dispatch: async (method, input) => {
        try { return await service.dispatch(method, input); }
        finally { if (method === "agent.deletion.execute") completed.resolve(); }
      } });
    } catch (error) {
      if (error?.code === "EPERM" && error?.syscall === "listen") {
        context.skip("Sandbox denies private socket listen; transport disconnect verification requires an allowed test runner");
        return;
      }
      throw error;
    }
    state.management_endpoint = channel.endpoint;
    const operation_id = randomUUID();
    const pending = request_management(state, root, "agent.deletion.execute", { id: "fixture", operation_id }, 80);
    const timed_out = assert.rejects(pending, error => error.code === "operation_timeout");
    await entered.promise;
    await timed_out;
    const before = await request_management(state, root, "agent.deletion.result", { id: "fixture", operation_id });
    assert.equal(before.operation.state, "prepared");
    assert.equal(before.operation.committed, false);
    proceed.resolve(); await completed.promise;
    const after = await request_management(state, root, "agent.deletion.result", { id: "fixture", operation_id });
    assert.equal(after.operation.state, "completed");
    assert.equal(after.operation.committed, true);
    agents.create({ agent_id: "fixture", name: "Replacement" });
    const retried = await request_management(state, root, "agent.deletion.execute", { id: "fixture", operation_id });
    assert.equal(retried.operation.state, "completed");
    assert.equal(agents.get("fixture").name, "Replacement");
  } finally {
    proceed.resolve();
    await channel?.close(); await service.dispose(); lease.release();
    await fs.rm(root, { recursive: true, force: true });
  }
});
