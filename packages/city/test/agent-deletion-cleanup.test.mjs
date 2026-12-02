/** Agent 删除清理边界回归：只用临时 scope 和可控 rm 验证全局锁、操作去重与日志恢复。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { AgentRepository, ResourceCoordinator, ResourceService } from "../bin/local/index.js";
import { AgentDeletionStore } from "../bin/local/resources/AgentDeletionStore.js";

function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function within(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Unrelated mutation is blocked by physical cleanup")), 2000); })]); }
  finally { clearTimeout(timer); }
}
async function fixture(run, owner) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-cleanup-"));
  const agents = new AgentRepository(root);
  agents.create({ agent_id: "example", name: "Example" });
  const coordinator = new ResourceCoordinator();
  const service = new ResourceService({ root_path: root, agents, coordinator, workspaces: null, immutable: false,
    agent_references: async () => [], agent_deletion_owners: [owner ?? { id: "fixture", inspect: async () => [] }],
  });
  try { await run({ root, agents, coordinator, service, deletion: service.agents.deletion }); }
  finally { await service.dispose(); await fs.rm(root, { recursive: true, force: true }); }
}

test("blocked recursive cleanup releases global mutation and owner gates while same UUID shares one cleanup", async () => {
  let guarded = false;
  await fixture(async ({ root, agents, coordinator, service, deletion }) => {
    const operation_id = randomUUID();
    const target = path.join(root, "runtimes", "city", "agent-deletions", operation_id, "agent");
    const entered = deferred();
    const proceed = deferred();
    const original_rm = fs.rm;
    let removes = 0;
    let deleting;
    let retry;
    try {
      fs.rm = async (file, options) => {
        if (file === target) { removes++; entered.resolve(); await proceed.promise; }
        return await original_rm(file, options);
      };
      deleting = deletion.execute("example", undefined, operation_id);
      await entered.promise;
      assert.equal(guarded, false, "owner guard should end after old runtime invalidation and commit");
      assert.equal(coordinator.blocked_agents.has("example"), false);
      const snapshot = (await deletion.operation_result("example", operation_id)).operation;
      assert.equal(snapshot.committed, true);
      assert.equal(snapshot.cleanup_pending, true);
      assert.equal(snapshot.state, "committed");
      await within(service.agents.create({ id: "unrelated", name: "Unrelated" }));
      await within(service.agents.create({ id: "example", name: "Replacement" }));
      assert.equal(agents.get("example").name, "Replacement");
      retry = deletion.execute("example", undefined, operation_id);
      const second_store = new AgentDeletionStore(root);
      const joined = second_store.cleanup(snapshot);
      const settling = service.dispose();
      let disposed = false;
      void settling.then(() => { disposed = true; });
      await within(coordinator.mutate(() => assert.equal(disposed, false)));
      proceed.resolve();
      const [first, repeated, cleaned] = await Promise.all([deleting, retry, joined, settling]);
      assert.equal(removes, 1);
      assert.equal(first.operation.state, "completed");
      assert.deepEqual(first, repeated);
      assert.deepEqual(first.operation, cleaned);
      assert.equal(agents.get("example").name, "Replacement");
      // 一个新 Store 带着旧 committed 快照也不能把 completed 写回 pending。
      await second_store.cleanup(snapshot);
      assert.equal(removes, 1);
      assert.equal((await second_store.read(operation_id)).state, "completed");
      assert.equal((await second_store.read(operation_id)).cleanup_pending, false);
    } finally {
      proceed.resolve();
      await Promise.allSettled([deleting, retry].filter(Boolean));
      fs.rm = original_rm;
    }
  }, { id: "fixture", inspect: async () => [], guard: async () => { guarded = true; return () => { guarded = false; }; } });
});

test("already committed retry never acquires global mutation lock and failed cleanup can recover with a fresh store", async () => fixture(async ({ root, agents, coordinator, deletion }) => {
  const operation_id = randomUUID();
  const inspection = await deletion.inspect("example");
  const snapshot = await deletion.store.commit(await deletion.store.prepare("example", inspection.revision, operation_id));
  agents.create({ agent_id: "example", name: "Replacement" });
  const target = path.join(root, "runtimes", "city", "agent-deletions", operation_id, "agent");
  const entered = deferred();
  const proceed = deferred();
  const original_rm = fs.rm;
  let failed;
  let retry;
  try {
    fs.rm = async (file, options) => {
      if (file === target) { entered.resolve(); await proceed.promise; throw Object.assign(new Error("fixture cleanup denied"), { code: "EACCES" }); }
      return await original_rm(file, options);
    };
    retry = deletion.execute("example", undefined, operation_id);
    await entered.promise;
    await within(coordinator.mutate(() => assert.equal(agents.get("example").name, "Replacement")));
    proceed.resolve();
    failed = await retry;
    assert.equal(failed.deleted, true);
    assert.equal(failed.operation.committed, true);
    assert.equal(failed.operation.cleanup_pending, true);
    assert.equal(failed.operation.state, "committed");
  } finally { proceed.resolve(); await retry; fs.rm = original_rm; }
  const recovered_store = new AgentDeletionStore(root);
  assert.deepEqual(await recovered_store.pending_agents(), [], "committed cleanup is not a prepared admission closure");
  const recovered = await recovered_store.cleanup(snapshot);
  assert.equal(recovered.state, "completed");
  await recovered_store.cleanup(failed.operation);
  assert.equal((await recovered_store.read(operation_id)).state, "completed");
  assert.equal(agents.get("example").name, "Replacement");
}));

for (const failure_kind of ["before_publish", "after_publish"]) {
  test(`cleanup receipt ${failure_kind} failure recovers monotonically without touching active replacement`, async () => fixture(async ({ root, agents, deletion }) => {
    const operation_id = randomUUID();
    const inspection = await deletion.inspect("example");
    const snapshot = await deletion.store.commit(await deletion.store.prepare("example", inspection.revision, operation_id));
    agents.create({ agent_id: "example", name: "Replacement" });
    const journal = path.join(root, "runtimes", "city", "agent-deletions", `${operation_id}.json`);
    const original_rename = fs.rename;
    let injected = false;
    let result;
    try {
      fs.rename = async (from, to) => {
        if (to === journal && !injected && JSON.parse(await fs.readFile(from, "utf8")).state === "completed") {
          injected = true;
          if (failure_kind === "after_publish") await original_rename(from, to);
          throw new Error(`fixture receipt ${failure_kind} failure`);
        }
        return await original_rename(from, to);
      };
      // 原子写入器使用 node:fs/promises 的具名 rename，明确同步内建模块绑定。
      syncBuiltinESMExports();
      result = await deletion.store.cleanup(snapshot);
    } finally { fs.rename = original_rename; syncBuiltinESMExports(); }
    assert.equal(injected, true);
    assert.equal(result.committed, true);
    const persisted = await deletion.store.read(operation_id);
    if (failure_kind === "after_publish") {
      assert.equal(result.state, "completed");
      assert.equal(result.cleanup_pending, false);
      assert.equal(persisted.state, "completed", "a published completed receipt must never regress");
    } else {
      assert.equal(result.state, "committed");
      assert.equal(result.cleanup_pending, true);
      assert.equal(persisted.state, "committed");
    }
    const reopened = new AgentDeletionStore(root);
    assert.equal((await reopened.cleanup(snapshot)).state, "completed");
    assert.equal((await reopened.read(operation_id)).cleanup_pending, false);
    assert.equal(agents.get("example").name, "Replacement");
  }));
}

test("post-commit journal read failure retains deleted fact and a later original-UUID retry recovers", async () => fixture(async ({ agents, deletion }) => {
  const operation_id = randomUUID();
  const original_read = deletion.store.read.bind(deletion.store);
  try {
    deletion.store.read = async id => {
      const operation = await original_read(id);
      if (operation?.committed) throw new Error("fixture journal temporarily unreadable");
      return operation;
    };
    await assert.rejects(deletion.execute("example", undefined, operation_id), error => error.code === "partial_failure"
      && error.details.deleted === true && error.details.committed === true && error.details.cleanup_pending === true);
    assert.equal(agents.get("example"), null);
  } finally { deletion.store.read = original_read; }
  assert.equal((await deletion.operation_result("example", operation_id)).operation.state, "committed");
  agents.create({ agent_id: "example", name: "Replacement" });
  assert.equal((await deletion.execute("example", undefined, operation_id)).operation.state, "completed");
  assert.equal(agents.get("example").name, "Replacement");
}));
