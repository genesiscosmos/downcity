/** 合成临时平台回归：不读取真实 Agent/Session 数据，不启动服务，不构建或清理共享 bin。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const build_root = process.env.MEMORY_TEST_BUILD_ROOT;
const module_root = build_root ? pathToFileURL(`${path.resolve(build_root)}/memory/`) : new URL("../../../bin/memory/", import.meta.url);
const load = (name) => import(new URL(name, module_root));
const { MemoryAgentLifecycle } = await load("storage/MemoryAgentLifecycle.js");
const { MemoryAgentStorageAdapter } = await load("adapters/MemoryAgentStorageAdapter.js");
const { FileMemoryStorageAdapter } = await load("adapters/FileMemoryStorageAdapter.js");
const { MemoryStorageRouter } = await load("adapters/MemoryStorageRouter.js");
const { BuiltinMemoryProvider } = await load("providers/MemoryRecordsProvider.js");
const { protect_memory_provider } = await load("application/MemoryAgentProvider.js");
const { MemoryJobStore } = await load("storage/MemoryJobStore.js");
const { MemoryCoordinator } = await load("application/MemoryCoordinator.js");
const { capture_memory_source } = await load("application/MemorySourceBinding.js");
const { MemoryDeliveryStore } = await load("storage/MemoryDeliveryStore.js");
const { MemoryDelivery } = await load("application/MemoryDelivery.js");
const { MemorySignalStore } = await load("storage/MemorySignalStore.js");
const { MemoryDreaming } = await load("application/MemoryDreaming.js");
const { register_memory_management_actions } = await load("host/MemoryManagementActions.js");
const { read_memory_agent_references } = await load("storage/MemoryAgentReferences.js");
const { memory_configuration_agent_ids } = await load("storage/MemoryAgentConfiguration.js");

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
const access_for = () => ({ agent_id: "synthetic_agent", workspace_id: "synthetic_workspace", city_memory_available: true });
const job_input = () => ({ kind: "digest", access: access_for(), scope: "agent", memory_kind: "knowledge", request_key: "request",
  instruction: "synthetic", sources: [{ source_id: "source", agent_id: "synthetic_agent", category: "request", role: "request", text: "synthetic" }] });
async function fixture(context) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-memory-agent-life-"));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const agent_path = path.join(root, "agents/synthetic_agent");
  await fs.mkdir(agent_path, { recursive: true });
  await fs.mkdir(path.join(root, "agents/synthetic_executor"), { recursive: true });
  const lifecycle = new MemoryAgentLifecycle(root);
  const adapters = [];
  const storage = new MemoryStorageRouter({ agent_lifecycle: lifecycle,
    shared_storage: new FileMemoryStorageAdapter({ root_path: path.join(root, "shared") }),
    user_storage: new FileMemoryStorageAdapter({ root_path: path.join(root, "powers/memory/user") }),
    create_agent_storage: (agent_id) => {
      const adapter = new MemoryAgentStorageAdapter(new FileMemoryStorageAdapter({ root_path: path.join(root, "agents", agent_id, "memory") }), lifecycle, agent_id);
      adapters.push(adapter); return adapter;
    },
  });
  const provider = protect_memory_provider(new BuiltinMemoryProvider({ storage }), lifecycle);
  await provider.initialize();
  context.after(() => provider.dispose());
  return { root, agent_path, lifecycle, provider, storage, adapters };
}

test("direct Provider commit and lazy read close synchronously; old access and cached Adapter never enter a replacement Agent", async (context) => {
  const { root, agent_path, lifecycle, provider, adapters } = await fixture(context);
  const old_access = access_for();
  await provider.transactions.read_version({ access: old_access, scope: "agent" });
  const old_adapter = adapters[0];
  const release = await lifecycle.guard("synthetic_agent");
  await assert.rejects(provider.transactions.commit({ access: old_access, scope: "agent", commit_id: "blocked", changes: [] }), /guarded/);
  await assert.rejects(provider.list({ access: access_for(), scope: "agent" }), /guarded/);
  await assert.rejects(old_adapter.initialize(), /guarded/);
  assert.deepEqual(lifecycle.inspect("synthetic_agent"), []);
  await fs.rename(agent_path, path.join(root, "renamed-agent"));
  release(); release();
  await assert.rejects(old_adapter.write("late.txt", "late"), /ENOENT/);
  await assert.rejects(fs.access(agent_path));
  await fs.mkdir(agent_path);
  await assert.rejects(provider.transactions.commit({ access: old_access, scope: "agent", commit_id: "stale", changes: [] }), /Stale/);
  await assert.rejects(old_adapter.initialize(), /Stale/);
  assert.equal((await provider.list({ access: access_for(), scope: "agent" })).total, 0);
  assert.equal(adapters.length, 2);
});

test("guard reports an admitted direct Provider write as busy and lets it finish without cancellation", async (context) => {
  const { lifecycle, provider, storage } = await fixture(context);
  await provider.transactions.read_version({ access: access_for(), scope: "agent" });
  const entered = deferred(); const proceed = deferred();
  const original_write = storage.write.bind(storage);
  storage.write = async (...args) => { entered.resolve(); await proceed.promise; await original_write(...args); };
  const pending = provider.transactions.commit({ access: access_for(), scope: "agent", commit_id: "actual-commit", changes: [{ operation: "create", kind: "knowledge", title: "Synthetic", content: "Synthetic content", sources: [capture_memory_source({ source_type: "request", role: "request" }, "Synthetic content")] }] });
  await entered.promise;
  const release = await lifecycle.guard("synthetic_agent");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  await assert.rejects(provider.list({ access: access_for() }), /guarded/);
  proceed.resolve(); await pending;
  assert.deepEqual(lifecycle.inspect("synthetic_agent"), []);
  release();
});

test("Job submission holds source/execution admission across model resolution; durable retries reject a replacement lifetime", async (context) => {
  const { root, agent_path, lifecycle, provider } = await fixture(context);
  const jobs = new MemoryJobStore(path.join(root, "power/processing"), lifecycle);
  await jobs.initialize(); context.after(() => jobs.dispose());
  const entered = deferred(); const proceed = deferred();
  const coordinator = new MemoryCoordinator({ host: { config: { get: () => ({}) } }, provider, jobs, agent_lifecycle: lifecycle,
    execution_agent_id: "synthetic_executor", resolve_model_binding: async () => { entered.resolve(); await proceed.promise; return undefined; } });
  const pending = coordinator.submit(job_input());
  await entered.promise;
  const release = await lifecycle.guard("synthetic_executor");
  assert.equal(lifecycle.inspect("synthetic_executor")[0].kind, "memory_busy");
  await assert.rejects(coordinator.submit({ ...job_input(), request_key: "blocked" }), /guarded/);
  proceed.resolve(); const job = await pending;
  assert.equal(job.status, "failed");
  assert.ok(job.agent_generations.synthetic_executor);
  release();
  const guard_agent = await lifecycle.guard("synthetic_agent");
  await fs.rename(agent_path, path.join(root, "retired")); guard_agent(); await fs.mkdir(agent_path);
  await assert.rejects(coordinator.retry(await jobs.read(job.job_id)), /Stale/);
});

test("feedback delivery is busy until host acknowledgement; stale subscriptions cannot deliver to same-name Agent", async (context) => {
  const { root, agent_path, lifecycle } = await fixture(context);
  const jobs = new MemoryJobStore(path.join(root, "power/processing"), lifecycle);
  await jobs.initialize(); context.after(() => jobs.dispose());
  const job = await jobs.create(job_input());
  const store = new MemoryDeliveryStore(path.join(root, "power/delivery"), lifecycle);
  const recipient = { agent_id: "synthetic_agent", type: "chat", session_id: "synthetic_session", caller_turn_id: "synthetic_turn" };
  await store.subscribe(job.job_id, recipient);
  const entered = deferred(); const proceed = deferred(); let deliveries = 0;
  const delivery = new MemoryDelivery(jobs, store, async () => { deliveries++; entered.resolve(); await proceed.promise; return "saved"; }, { warn() {} });
  context.after(() => delivery.dispose());
  delivery.wake(); await entered.promise;
  const release = await lifecycle.guard("synthetic_agent");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  await assert.rejects(store.subscribe("a".repeat(64), recipient), /guarded/);
  proceed.resolve(); await delivery.running;
  assert.deepEqual(await read_memory_agent_references(path.join(root, "power"), "synthetic_agent"), []);
  await fs.rename(agent_path, path.join(root, "retired")); release(); await fs.mkdir(agent_path);
  const subscription = (await store.list())[0];
  await assert.rejects(store.process(subscription.subscription_id, async () => { deliveries++; }), /Stale/);
  assert.equal(deliveries, 1);
});

test("dream configure protects validation through ledger commit; old disabled ledger is not inherited by a new Agent", async (context) => {
  const { root, agent_path, lifecycle } = await fixture(context);
  const store = new MemorySignalStore(path.join(root, "powers/memory/dreaming"), lifecycle);
  const entered = deferred(); const proceed = deferred();
  const host = { storage: { path: path.join(root, "power") }, system: { list_agents: async () => {
    entered.resolve(); await proceed.promise; return [{ agent_id: "synthetic_agent" }];
  } } };
  const dreaming = new MemoryDreaming(host, store, {}, {}, async () => access_for(), {}, lifecycle);
  const scope = { agent_id: "synthetic_agent", scope: "agent" };
  const pending = dreaming.configure(scope, false); await entered.promise;
  const release = await lifecycle.guard("synthetic_agent");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  await assert.rejects(dreaming.configure({ ...scope }, true), /guarded/);
  proceed.resolve(); await pending;
  await fs.rename(agent_path, path.join(root, "retired")); release(); await fs.mkdir(agent_path);
  await assert.rejects(store.mutate({ ...scope }, (ledger) => { ledger.enabled = true; }), /Stale/);
});

test("read-only reference projection covers all active Job phases, source identity and undelivered terminal generation", async (context) => {
  const { root } = await fixture(context);
  const power_path = path.join(root, "power");
  const jobs_path = path.join(power_path, "processing/records-v2/jobs");
  const delivery_path = path.join(power_path, "delivery/records-v2/subscriptions");
  await fs.mkdir(jobs_path, { recursive: true }); await fs.mkdir(delivery_path, { recursive: true });
  for (const [index, status] of ["queued", "running", "committing", "retry_wait"].entries()) {
    const job_id = String(index + 1).repeat(64);
    await fs.writeFile(path.join(jobs_path, `${job_id}.json`), JSON.stringify({ ...job_input(), access: { agent_id: "other" }, job_id, status }));
  }
  const job_id = "a".repeat(64);
  await fs.writeFile(path.join(jobs_path, `${job_id}.json`), JSON.stringify({ ...job_input(), job_id, status: "succeeded", attempt: 2 }));
  await fs.writeFile(path.join(delivery_path, `${job_id}.json`), JSON.stringify({ subscription_id: job_id, job_id,
    recipient: { agent_id: "synthetic_agent" }, delivery_status: "saved", delivered_generation: "1:failed" }));
  const references = await read_memory_agent_references(power_path, "synthetic_agent");
  assert.equal(references.filter(item => item.kind === "memory_job").length, 4);
  assert.equal(references.filter(item => item.kind === "memory_delivery").length, 1);
  assert.deepEqual(memory_configuration_agent_ids({ execution_agent_id: "synthetic_executor" }), ["synthetic_executor"]);
  assert.throws(() => memory_configuration_agent_ids({ execution_agent_id: "../bad" }), /Invalid/);
});

test("independently admitted child remains busy after its parent returns", async (context) => {
  const { lifecycle } = await fixture(context);
  const entered = deferred(); const proceed = deferred(); let child;
  await lifecycle.run(["synthetic_agent"], {}, async () => {
    child = lifecycle.run(["synthetic_agent"], {}, async () => { entered.resolve(); await proceed.promise; });
    await entered.promise;
  });
  const release = await lifecycle.guard("synthetic_agent");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  proceed.resolve(); await child;
  assert.deepEqual(lifecycle.inspect("synthetic_agent"), []);
  release();
});

test("historical terminal Job without lifetime evidence stays read-only", async (context) => {
  const { root, lifecycle } = await fixture(context);
  const jobs = new MemoryJobStore(path.join(root, "power/processing"), lifecycle);
  await jobs.initialize(); context.after(() => jobs.dispose());
  const legacy = { ...job_input(), job_id: "f".repeat(64), status: "failed" };
  await assert.rejects(jobs.assert_lifetime(legacy), /no Agent lifetime binding/);
});

test("queued recovery deferred by guard resumes after rejection without cancelling or failing the Job", async (context) => {
  const { root, lifecycle, provider } = await fixture(context);
  const jobs = new MemoryJobStore(path.join(root, "power/processing"), lifecycle);
  await jobs.initialize(); context.after(() => jobs.dispose());
  const job = await jobs.create({ ...job_input(), model: { client: "synthetic", id: "synthetic" }, binding_id: "synthetic_binding" });
  // 此回归只替换模型执行体，真实恢复、账本、准入与队列保持运行。
  const coordinator = new MemoryCoordinator({ host: { system: { register_execution_profile: () => () => {} }, logger: { warn() {} } }, provider, jobs, agent_lifecycle: lifecycle });
  const entered = deferred(); let executed = 0;
  coordinator.execute = async () => { executed++; entered.resolve(); };
  const release = await lifecycle.guard("synthetic_agent");
  await coordinator.initialize(); await coordinator.chain;
  assert.equal(executed, 0);
  assert.equal((await jobs.read(job.job_id)).status, "queued");
  release(); coordinator.resume_agent_work(); await entered.promise; await coordinator.chain;
  assert.equal(executed, 1);
  await coordinator.dispose();
});

test("running Job stage from an independent Session queue continues admission while guard reports busy", async (context) => {
  const { root, lifecycle } = await fixture(context);
  const jobs = new MemoryJobStore(path.join(root, "power/processing"), lifecycle);
  await jobs.initialize(); context.after(() => jobs.dispose());
  const created = await jobs.create({ ...job_input(), model: { client: "synthetic", id: "synthetic" }, binding_id: "synthetic_binding" });
  const job = await jobs.update(created.job_id, { status: "running", session_id: "synthetic_session" });
  const entered = deferred(); const proceed = deferred();
  const execution = jobs.with_execution(job.job_id, async () => { entered.resolve(); await proceed.promise; });
  await entered.promise;
  const release = await lifecycle.guard("synthetic_agent");
  // 此处在测试队列调用，刻意不继承 with_execution 的 AsyncLocalStorage。
  await jobs.stage(job.job_id, "synthetic_session", { skip_reason: "No durable facts" });
  assert.equal((await jobs.read(job.job_id)).skip_reason, "No durable facts");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  proceed.resolve(); await execution;
  await assert.rejects(jobs.update(job.job_id, { status: "skipped" }), /guarded/);
  release();
});

test("host management binds target lifetime before awaiting the Agent catalog", async (context) => {
  const { root, agent_path, lifecycle, provider } = await fixture(context);
  const actions = new Map(); const entered = deferred(); const proceed = deferred();
  const host = { power: { action: (action) => actions.set(action.id, action) }, system: { list_agents: async () => {
    entered.resolve(); await proceed.promise; return [{ agent_id: "synthetic_agent" }];
  } } };
  register_memory_management_actions(host, provider, undefined, lifecycle);
  const pending = actions.get("memory.remember").run({ routing: { scope: "agent", agent_id: "synthetic_agent" },
    payload: { scope: "agent", kind: "knowledge", title: "Synthetic", content: "Synthetic", request_id: "synthetic" } });
  await entered.promise;
  const release = await lifecycle.guard("synthetic_agent");
  assert.equal(lifecycle.inspect("synthetic_agent")[0].kind, "memory_busy");
  await assert.rejects(actions.get("memory.list").run({ routing: { scope: "agent", agent_id: "synthetic_agent" }, payload: {} }), /guarded/);
  // 模拟外部目录替换，证明即使宿主返回旧目录快照也不能写入新同名 Agent。
  await fs.rename(agent_path, path.join(root, "retired")); release(); await fs.mkdir(agent_path);
  proceed.resolve(); await assert.rejects(pending, /Stale/);
  assert.deepEqual(await fs.readdir(agent_path), []);
});
