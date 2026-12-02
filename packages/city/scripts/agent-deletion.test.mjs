/** Agent 删除隔离回归：只使用临时 root 与合成所有者，不连接真实宿主或数据目录。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { AgentRepository, ResourceCoordinator, ResourceService } from "../bin/local/index.js";
import { AgentDeletionStore } from "../bin/local/resources/AgentDeletionStore.js";

async function fixture(run, owners = [{ id: "fixture", inspect: async () => [] }], host) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-deletion-"));
  try {
    const agents = new AgentRepository(root);
    agents.create({ agent_id: "example", name: "Example" });
    const coordinator = new ResourceCoordinator();
    const service = new ResourceService({ root_path: root, agents, coordinator, workspaces: null, immutable: false, agent_references: async () => [], agent_deletion_owners: owners, ...(host ? { host } : {}) });
    try { await run({ root, agents, coordinator, service, deletion: service.agents.deletion }); }
    finally { await service.dispose(); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test("preflight is readonly and execute/retry has one durable commit", async () => fixture(async ({ root, service, agents }) => {
  const inspect = await service.dispatch("agent.deletion.inspect", { id: "example" });
  assert.equal(inspect.status, "ready");
  await assert.rejects(fs.stat(path.join(root, "runtimes", "city", "agent-deletions")), { code: "ENOENT" });
  const operation_id = randomUUID();
  const first = await service.dispatch("agent.deletion.execute", { id: "example", operation_id, if_revision: inspect.revision });
  assert.equal(first.operation.state, "completed");
  assert.equal(first.deleted, true);
  assert.equal(agents.get("example"), null);
  assert.deepEqual(await service.dispatch("agent.deletion.result", { id: "example", operation_id }), { operation: first.operation });
  const retry = await service.dispatch("agent.deletion.execute", { id: "example", operation_id });
  assert.deepEqual(retry, first);
}));

test("real references and evidence gaps remain distinct and never prepare deletion", async () => fixture(async ({ deletion, agents, root }) => {
  const inspection = await deletion.inspect("example");
  assert.equal(inspection.status, "needs_review");
  assert.deepEqual(inspection.findings.map(item => item.status), ["blocked", "unknown"]);
  await assert.rejects(deletion.execute("example", undefined, randomUUID()), error => error.code === "needs_review");
  assert.ok(agents.get("example"));
  await assert.rejects(fs.stat(path.join(root, "runtimes", "city", "agent-deletions")), { code: "ENOENT" });
}, [{ id: "fixture", inspect: async () => [
  { owner: "fixture", status: "blocked", kind: "pending_completion", details: { record_id: "real" } },
  { owner: "fixture", status: "unknown", kind: "unknown_turn", details: { turn_id: "legacy" } },
] }]));

test("same owner report is rechecked after guard and raced reference prevents commit", async () => {
  let guarded = false;
  let released = false;
  await fixture(async ({ deletion, coordinator, agents }) => {
    assert.equal((await deletion.inspect("example")).status, "ready");
    await assert.rejects(deletion.execute("example", undefined, randomUUID()), error => error.code === "dependency_conflict");
    assert.equal(released, true);
    assert.equal(coordinator.blocked_agents.has("example"), false);
    assert.ok(agents.get("example"));
  }, [{ id: "fixture", inspect: async () => guarded ? [{ owner: "fixture", status: "blocked", kind: "raced_reference", details: {} }] : [], guard: async () => { guarded = true; return () => { released = true; }; } }]);
});

test("failed runtime release has prepared receipt and same UUID can recover", async () => {
  let fail = true;
  const host = { city: { agents: { get: () => null } }, release_agent: async () => { if (fail) throw new Error("fixture release failure"); }, invalidate: () => {} };
  await fixture(async ({ deletion, agents, coordinator }) => {
    const operation_id = randomUUID();
    await assert.rejects(deletion.execute("example", undefined, operation_id), error => error.code === "partial_failure" && error.details.committed === false);
    assert.equal((await deletion.operation_result("example", operation_id)).operation.state, "prepared");
    assert.ok(agents.get("example"));
    assert.equal(coordinator.blocked_agents.has("example"), true);
    fail = false;
    assert.equal((await deletion.execute("example", undefined, operation_id)).deleted, true);
    assert.equal(coordinator.blocked_agents.has("example"), false);
  }, undefined, host);
});

test("rename confirmation loss preserves commit and cannot delete same-name replacement", async () => fixture(async ({ root, agents }) => {
  const store = new AgentDeletionStore(root);
  const operation_id = randomUUID();
  const prepared = await store.prepare("example", "fixture-revision", operation_id);
  const isolated = path.join(root, "runtimes", "city", "agent-deletions", operation_id);
  await fs.mkdir(isolated, { recursive: true });
  await fs.rename(path.join(root, "agents", "example"), path.join(isolated, "agent"));
  const committed = await store.read(operation_id);
  assert.equal(committed.committed, true);
  assert.equal(committed.cleanup_pending, true);
  assert.equal(prepared.committed, false);
  const replacement = agents.create({ agent_id: "example", name: "Replacement" });
  const cleaned = await store.cleanup(committed);
  assert.equal(cleaned.state, "completed");
  assert.equal(agents.get("example").created_at, replacement.created_at);
  assert.equal(agents.get("example").name, "Replacement");
  assert.equal((await store.cleanup(cleaned)).state, "completed");
  await assert.rejects(store.prepare("other", "fixture-revision", operation_id), error => error.code === "operation_conflict");
}));

test("directory reincarnation never follows a prepared operation into replacement", async () => fixture(async ({ root, agents }) => {
  const store = new AgentDeletionStore(root);
  const prepared = await store.prepare("example", "revision", randomUUID());
  await fs.rename(path.join(root, "agents", "example"), path.join(root, "original"));
  agents.create({ agent_id: "example", name: "Replacement" });
  await assert.rejects(store.commit(prepared), error => error.code === "needs_review");
  assert.equal(agents.get("example").name, "Replacement");
  assert.equal((await store.read(prepared.operation_id)).committed, false);
}));


test("physical cleanup failure returns committed receipt and recovers without touching replacement", async () => fixture(async ({ root, agents }) => {
  const store = new AgentDeletionStore(root);
  const operation_id = randomUUID();
  const committed = await store.commit(await store.prepare("example", "revision", operation_id));
  const target = path.join(root, "runtimes", "city", "agent-deletions", operation_id, "agent");
  const original_rm = fs.rm;
  let failed;
  try {
    fs.rm = async (file, options) => {
      if (file === target) throw Object.assign(new Error("fixture cleanup denied"), { code: "EACCES" });
      return await original_rm(file, options);
    };
    failed = await store.cleanup(committed);
  } finally { fs.rm = original_rm; }
  assert.equal(failed.committed, true);
  assert.equal(failed.cleanup_pending, true);
  assert.equal((await store.read(operation_id)).state, "committed");
  agents.create({ agent_id: "example", name: "Replacement" });
  assert.equal((await store.cleanup(failed)).state, "completed");
  assert.equal(agents.get("example").name, "Replacement");
}));

test("concurrent retries of the same UUID commit once", async () => fixture(async ({ deletion, agents }) => {
  const operation_id = randomUUID();
  const results = await Promise.all([deletion.execute("example", undefined, operation_id), deletion.execute("example", undefined, operation_id)]);
  assert.deepEqual(results[0], results[1]);
  agents.create({ agent_id: "example", name: "Replacement" });
  await deletion.execute("example", undefined, operation_id);
  assert.equal(agents.get("example").name, "Replacement");
}));


test("another operation cannot take over an unresolved prepared deletion", async () => fixture(async ({ deletion, agents }) => {
  const first_id = randomUUID();
  const second_id = randomUUID();
  const inspection = await deletion.inspect("example");
  await deletion.store.prepare("example", inspection.revision, first_id);
  await assert.rejects(deletion.execute("example", undefined, second_id), error => error.code === "resource_busy" && error.details.operation_id === first_id);
  assert.ok(agents.get("example"));
  assert.equal((await deletion.operation_result("example", second_id)).operation, null);
  assert.equal((await deletion.execute("example", undefined, first_id)).deleted, true);
}));

test("new coordinator restores prepared admission without resuming deletion", async () => fixture(async ({ root, agents, deletion }) => {
  const operation_id = randomUUID();
  const inspection = await deletion.inspect("example");
  await deletion.store.prepare("example", inspection.revision, operation_id);
  const coordinator = new ResourceCoordinator();
  const service = new ResourceService({ root_path: root, agents, coordinator, workspaces: null, immutable: false, agent_references: async () => [], agent_deletion_owners: [{ id: "fixture", inspect: async () => [] }] });
  try {
    await service.agents.deletion.restore_admission();
    assert.equal(coordinator.blocked_agents.has("example"), true);
    assert.ok(agents.get("example"));
    assert.equal((await service.agents.deletion.operation_result("example", operation_id)).operation.committed, false);
    assert.throws(() => coordinator.assert_available("example"), error => error.code === "resource_busy");
    assert.equal((await service.agents.deletion.execute("example", undefined, operation_id)).deleted, true);
    assert.equal(coordinator.blocked_agents.has("example"), false);
  } finally { await service.dispose(); }
}));

test("confirmation for an old directory cannot delete a same-name instance with the same revision", async () => fixture(async ({ root, agents, deletion }) => {
  const original = await deletion.inspect("example");
  await fs.rename(path.join(root, "agents", "example"), path.join(root, "previous"));
  agents.create({ agent_id: "example", name: "Example" });
  const replacement = await deletion.inspect("example");
  assert.equal(replacement.revision, original.revision);
  assert.notEqual(replacement.incarnation, original.incarnation);
  await assert.rejects(deletion.execute("example", original.revision, randomUUID(), original.incarnation), error => error.code === "revision_conflict");
  assert.ok(agents.get("example"));
}));
