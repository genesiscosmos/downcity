/** Memory 统一入口集成：只用合成根目录、伪宿主及确定性事务，不运行真实模型或用户数据迁移。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryBlock, BuiltinMemoryProvider, FileMemoryStorageAdapter, preview_memory_migration, memory_migration_preview_hash, publish_memory_migration } from "@downcity/blocks/memory";
import { MemoryProfile } from "../bin/memory/runtime/MemoryAgreementProjection.js";
import { build_profile_updates, mark_profile_snapshot } from "../bin/memory/runtime/MemoryContext.js";
import { MemoryJobStore } from "../bin/memory/storage/MemoryJobStore.js";
import { create_memory_session_tools } from "../bin/memory/runtime/MemoryRecordTools.js";
import { capture_memory_source } from "../bin/memory/application/MemorySourceBinding.js";
const management_memory_sources = (operation_id, input) => {
  const text = JSON.stringify(input);
  return [capture_memory_source({ source_type: "management_input", role: "user", locator: { operation_id }, excerpt: text }, text)];
};
import { MemorySignalStore } from "../bin/memory/storage/MemorySignalStore.js";
import { MemorySignalIntake } from "../bin/memory/application/MemorySignalIntake.js";
import { MemoryDreamPlanner } from "../bin/memory/application/MemoryDreamPlanner.js";
import { MemoryRecords } from "../bin/memory/application/MemoryRecords.js";
import { MemoryService } from "../bin/memory/application/MemoryService.js";
import { memory_job_changes } from "../bin/memory/application/MemoryJobCommit.js";
import { create_block_session_host } from "../../../city/bin/city/block/CityBlockSessionHost.js";
import { create_session_storage } from "../../../agent/scripts/helpers/SessionStorageFixture.mjs";
import { MEMORY_SESSION_KIND } from "../bin/memory/types/MemorySession.js";
import { resolve_session_block_system_fragments } from "../../../agent/bin/session/input/SessionSystem.js";
import { StepInput } from "../../../agent/bin/session/input/StepInput.js";
import { fit_request } from "../../../agent/bin/session/context/ContextBudget.js";

async function start(context, use_builtin_routing = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-memory-integration-"));
  // 合成宿主声明的 Agent 必须具有真实隔离目录，供生命周期身份核验。
  await fs.mkdir(path.join(root, "agents", "synthetic_agent"), { recursive: true });
  context.after(async () => await fs.rm(root, { recursive: true, force: true }));
  const storage = new FileMemoryStorageAdapter({ root_path: path.join(root, "data") });
  const provider = new BuiltinMemoryProvider({ storage });
  const actions = new Map();
  const host = { abort_signal: new AbortController().signal, data_root_path: root, storage: { path: path.join(root, "host"), files: {} },
    config: { get: () => ({}), set: async () => {}, path: "" },
    block: { action: (action) => actions.set(action.id, action), config_action() {} },
    logger: { log: async () => {}, debug() {}, warn() {}, error() {}, info() {} },
    system: { read_local_user: async () => ({ user_id: "local", display_name: "", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" }), register_execution_profile: () => () => {}, list_agents: async () => [{ agent_id: "synthetic_agent", name: "Synthetic" }],
      list_workspaces: async () => [{ workspace_id: "project", name: "Project" }] } };
  const block = new MemoryBlock({ ...(use_builtin_routing ? {} : { provider }), platform_root_path: root });
  await block.initialize(host); context.after(async () => await block.dispose());
  return { root, storage, provider: block.provider, block, actions };
}
async function activate(storage, type, id) {
  const scope = { type, id };
  const prefix = type === "agent" ? `agent/${id}` : `${type}/${Buffer.from(id).toString("hex")}`;
  const preview = preview_memory_migration(scope, [], []);
  await publish_memory_migration({ storage, scope_prefix: prefix, preview, expected_preview_hash: memory_migration_preview_hash(preview), authorization: "explicit_management_migration", confirmed_empty: true, with_write_barrier: async (publish) => await publish() });
}

test("host User and Agent manage records with current versions and no fabricated Session", async (context) => {
  const { storage, actions } = await start(context);
  await activate(storage, "user", "local"); await activate(storage, "agent", "synthetic_agent");
  for (const routing of [{ scope: "user" }, { scope: "agent", agent_id: "synthetic_agent" }]) {
    const saved = await actions.get("memory.remember").run({ routing, payload: { scope: routing.scope, kind: "agreement", content: `条件 ${routing.scope}`, request_id: `create-${routing.scope}` } });
    assert.equal(saved.status, "committed"); assert.equal(saved.record.kind, "agreement"); assert.equal("title" in saved.record, false);
    assert.equal("sources" in saved.record, false);
    assert.equal(saved.record.session_id, undefined); assert.equal(saved.record.agent_id, undefined);
    const current = await actions.get("memory.read").run({ routing, payload: { memory_id: saved.record.memory_id } });
    const update = { memory_id: current.memory.memory_id, expected_version: current.memory.version, content: `更正 ${routing.scope}`, request_id: `update-${routing.scope}` };
    const receipt = await actions.get("memory.update").run({ routing, payload: update });
    assert.equal(receipt.status, "committed");
    assert.deepEqual(await actions.get("memory.update").run({ routing, payload: update }), receipt);
    await assert.rejects(actions.get("memory.update").run({ routing, payload: { ...update, request_id: "stale" } }), /version changed/);
    const list = await actions.get("memory.list").run({ routing, payload: { kind: "agreement" } });
    assert.equal(list.items.length, 1);
    await assert.rejects(actions.get("memory.list").run({ routing, payload: { topic: "legacy" } }));
  }
  await assert.rejects(actions.get("memory.list").run({ routing: { scope: "agent", agent_id: "foreign" }, payload: {} }), /unavailable/);
});

test("unmigrated material blocks system and turn hooks, and required errors survive Session fallback", async (context) => {
  const { block, storage } = await start(context);
  await storage.write("user/6c6f63616c/runtime/knowledge/current.json", "{}");
  const runtime = { agent: { id: "synthetic_agent" }, workspace: { id: "project" }, session: { kind: "chat" } };
  const system_hook = block.session_hooks.pipeline["session.system_context"][0];
  const turn_hook = block.session_hooks.pipeline["session.turn_context"][0];
  for (const hook of [system_hook, turn_hook]) {
    await assert.rejects(hook({ context: runtime, value: { blocks: [], system_blocks: [] } }), (error) => error.code === "SESSION_CONTEXT_REQUIRED" && String(error.cause).includes("MIGRATION_REQUIRED"));
  }
  await assert.rejects(resolve_session_block_system_fragments({ session_id: "synthetic", hooks: { guard: {}, effect: {}, pipeline: { "session.system_context": [(value, context) => system_hook({ value, context })] } }, context: runtime }), /Memory context unavailable/);
});

test("first-use empty scopes allow system and turn hooks including unregistered internal main", async (context) => {
  const { block, provider } = await start(context, true);
  for (const workspace_id of ["project", "agent-main:synthetic_agent", "group-main:synthetic_group"]) {
    const runtime = { agent: { id: "synthetic_agent" }, workspace: { id: workspace_id }, session: { kind: "chat" } };
    for (const hook of [block.session_hooks.pipeline["session.system_context"][0], block.session_hooks.pipeline["session.turn_context"][0]]) {
      await hook({ context: runtime, value: { blocks: [], system_blocks: [] } });
    }
    assert.equal((await provider.transactions.read_version({ access: { agent_id: "synthetic_agent", workspace_id, city_memory_available: true }, scope: "workspace" })).scope_version, "0");
  }
});

test("default builtin composition protects an external User Profile while a new Agent scope stays independent", async (context) => {
  const { root, block, provider } = await start(context, true);
  await fs.mkdir(path.join(root, "user"), { recursive: true });
  await fs.writeFile(path.join(root, "user/PROFILE.md"), "synthetic legacy rule");
  const access = { agent_id: "synthetic_agent", workspace_id: "agent-main:synthetic_agent", city_memory_available: true };
  assert.equal((await provider.transactions.read_version({ access, scope: "agent" })).scope_version, "0");
  const hook = block.session_hooks.pipeline["session.system_context"][0];
  await assert.rejects(hook({ context: { agent: { id: access.agent_id }, workspace: { id: access.workspace_id }, session: { kind: "chat" } }, value: { blocks: [], system_blocks: [] } }), /Memory context unavailable/);
  await assert.rejects(fs.stat(path.join(root, "host/user/runtime/records/current.json")), { code: "ENOENT" });
});

test("full projection exceeds old truncation limits, deletion explicitly retires frozen ID/version", async (context) => {
  const { storage, provider } = await start(context);
  await activate(storage, "user", "local"); await activate(storage, "agent", "synthetic_agent");
  const access = { agent_id: "synthetic_agent", city_memory_available: true };
  const rules = Array.from({ length: 4 }, (_, index) => ({ operation: "create", kind: "agreement", content: `${index}: ${"完整条件".repeat(2000)}`, sources: management_memory_sources(`op-${index}`, { input: `rule-${index}` }) }));
  const receipt = await provider.transactions.commit({ access, scope: "agent", commit_id: "large-profile", changes: rules });
  const profile = new MemoryProfile(provider);
  const frozen = await profile.context_block({ scope: "agent", agent_id: access.agent_id });
  assert.ok(frozen.content.length > 32000); assert.ok(frozen.content.includes(rules[3].content));
  const removed = receipt.changes[0].record;
  await provider.transactions.commit({ access, scope: "agent", commit_id: "remove-rule", changes: [{ operation: "delete", memory_id: removed.memory_id, expected_version: removed.version, sources: management_memory_sources("delete-op", {}) }] });
  const updates = await build_profile_updates(profile, access.agent_id, [{ source: "block", name: "memory/core/agent", content: mark_profile_snapshot(frozen) }]);
  const update = updates.find((block) => block.name === "memory/update/agent");
  assert.ok(!update.checkpoint_block.content.includes(removed.memory_id)); assert.ok(!update.checkpoint_block.content.includes(removed.content));
  assert.equal(update.checkpoint_block.position, "after_instruction");
});

test("preflight budget refuses impossible complete system instead of compacting away constraints", async () => {
  let advanced = 0;
  const step = { model: { id: "synthetic", context_window: 10000 }, system: [{ role: "system", content: "完整约束".repeat(10000) }], messages: [], tools: {}, context_window: 10000 };
  await assert.rejects(fit_request({ resolve: async () => step, advance: async () => { advanced++; return true; }, signal: new AbortController().signal, report: async () => {} }), /fixed system\/tools/);
  assert.equal(advanced, 0);
});

test("Job staging binds original sources, actual read version and declared kind; no Profile staging exists", async (context) => {
  const { root, storage, provider } = await start(context);
  await activate(storage, "agent", "synthetic_agent");
  const jobs = new MemoryJobStore(path.join(root, "synthetic-jobs")); await jobs.initialize(); context.after(async () => await jobs.dispose());
  const source = management_memory_sources("job-evidence", { content: "以后保留完整条件" })[0];
  const input = { request_key: "same", kind: "digest", access: { agent_id: "synthetic_agent", city_memory_available: true }, scope: "agent", memory_kind: "agreement",
    instruction: "retain", model: { downtown: "synthetic", id: "model" }, binding_id: "binding", sources: [{ source_id: source.source_id, agent_id: "synthetic_agent", category: "chat", role: "user", text: source.excerpt, bound_source: source }] };
  const job = await jobs.create(input);
  assert.equal((await jobs.create({ ...input, sources: [{ ...input.sources[0], bound_source: { ...source, captured_at: new Date().toISOString() } }] })).job_id, job.job_id);
  await jobs.update(job.job_id, { status: "running", session_id: "memory-synthetic" });
  const tools = create_memory_session_tools({ jobs, provider }, job.job_id);
  assert.equal(tools.memory_stage_profile, undefined);
  const runtime = { agent_id: "synthetic_agent", session_id: "memory-synthetic", session_type: "work", session_kind: MEMORY_SESSION_KIND };
  await assert.rejects(tools.memory_stage.execute({ changes: [] }, runtime));
  await tools.memory_sources.execute({}, runtime);
  const change = { operation: "create", kind: "agreement", content: "以后保留完整条件", source_ids: [source.source_id], source_excerpts: [{ source_id: source.source_id, excerpt: source.excerpt }] };
  await assert.rejects(tools.memory_stage.execute({ changes: [change] }, runtime), /prior search/);
  await assert.rejects(tools.memory_stage.execute({ changes: [{ ...change, operation: "update", memory_id: "foreign", expected_version: "fake", kind: undefined }] }, runtime));
  await tools.memory_query.execute({ query: "agreement" }, runtime);
  await assert.rejects(tools.memory_stage.execute({ changes: [{ ...change, source_excerpts: [{ source_id: source.source_id, excerpt: "fabricated quote" }] }] }, runtime), /exactly match/);
  const staged = await tools.memory_stage.execute({ changes: [change] }, runtime);
  assert.equal(staged.committed, false);
  const current = await jobs.read(job.job_id);
  const { memory_job_changes } = await import("../bin/memory/application/MemoryJobCommit.js");
  const receipt = await provider.transactions.commit({ access: input.access, scope: "agent", commit_id: `job:${job.job_id}`, changes: memory_job_changes(current) });
  assert.equal(receipt.changes[0].record.kind, "agreement");
  assert.equal("sources" in receipt.changes[0].record, false);
  await assert.rejects(tools.memory_stage.execute({ changes: [change] }, runtime), /one outcome/);

});


test("semantic workflows accept direct records, preserve creation context and digest only SQLite body text", async (context) => {
  const { root, provider } = await start(context);
  const access = { agent_id: "synthetic_agent", workspace_id: "project", city_memory_available: true };
  const session_id = "a65c231b-af6b-41f8-b4ed-4cd51c378d4e";
  await fs.mkdir(path.join(root, "source"), { recursive: true });
  const session_storage = await create_session_storage({ agent_id: access.agent_id, session_id, workspace_id: "project",
    origin: { category: "chat", type: "chat" }, database_path: path.join(root, "source/sessions.db"), files: {} });
  await session_storage.initialize(); context.after(async () => await session_storage.dispose());
  const message = (message_id, role, text, extra = {}) => ({ message_id, session_id, turn_id: "source-turn", revision: 1, role,
    created_at: 1, updated_at: 1, meta: { from: { kind: "user", user_id: "local" } },
    parts: [{ part_id: `${message_id}-text`, sequence: 1, type: "text", text }], ...extra });
  const tool_payload = "TOOL_ONLY_".repeat(250_000);
  await session_storage.create_message(message("user", "user", "Keep complete conditions", { parts: [
    { part_id: "user-text", sequence: 1, type: "text", text: "Keep complete conditions" },
    { part_id: "user-context", sequence: 2, type: "context", tag: "synthetic", context: "CONTEXT_ONLY" },
  ] }));
  await session_storage.create_message(message("agent", "agent", "Observed a bounded result", { state: "streaming", stable_part_sequence: 1, parts: [
    { part_id: "agent-text", sequence: 1, step_id: "step", type: "text", text: "Observed a bounded result", state: "done" },
    { part_id: "agent-tool", sequence: 2, step_id: "step", type: "tool", tool_call_id: "call", tool_name: "synthetic", state: "running", input: { payload: tool_payload } },
  ] }));
  const sessions = { get: async () => ({ workspace_id: "project", kind: "normal" }), read_session_storage: async () => session_storage };
  const ports = create_block_session_host("memory", { get_agent: () => ({ sessions }) }, {});
  let reads = 0;
  const host = { system: { ...ports, read_agent_session_text_page: async (input) => { reads++; return ports.read_agent_session_text_page(input); },
    read_agent_session_messages: async () => { throw new Error("Full history forbidden"); },
    read_agent_session_message: async () => { throw new Error("Full message forbidden"); } } };
  const caller = { agent: { id: access.agent_id, sessions }, workspace: { id: "project" }, session: { id: "caller", type: "chat" } };
  const records = new MemoryRecords(provider);
  const initial = await records.remember(caller, access, { scope: "agent", kind: "agreement", content: "Keep explicit conditions" });
  const jobs = new MemoryJobStore(path.join(root, "semantic-jobs")); await jobs.initialize(); context.after(async () => await jobs.dispose());
  const submit = async (input) => jobs.create({ ...input, model: { downtown: "synthetic", id: "model" }, binding_id: "binding" });
  const service = new MemoryService(provider, jobs, { submit }, host, { subscribe: async () => {} });
  const revise = await service.revise(caller, access, { memory_id: initial.record.memory_id, expected_version: initial.record.version,
    instruction: "Keep all conditions and add an explicit limit", evidence: "Limit applies only to this project" });
  const replay = await service.revise({ ...caller, session: { id: "later-caller", type: "work" } }, access,
    { memory_id: initial.record.memory_id, expected_version: initial.record.version, instruction: "Keep all conditions and add an explicit limit", evidence: "Limit applies only to this project" });
  assert.equal(replay.job_id, revise.job_id); assert.equal(reads, 0);
  const optimize = await service.optimize(caller, access, { scope: "agent", kind: "agreement" });
  const optimize_job = await jobs.read(optimize.job_id);
  assert.equal(optimize_job.sources[0].bound_source.source_type, "memory_record");
  assert.ok(optimize_job.sources[0].text.includes(initial.record.content)); assert.equal(reads, 0);
  const digest = await service.digest(caller, access, { session_id, type: "chat", scope: "agent", kind: "knowledge" });
  const digest_job = await jobs.read(digest.job_id);
  assert.ok(reads > 0);
  assert.deepEqual(digest_job.sources.map(source => source.text), ["Keep complete conditions", "Observed a bounded result"]);
  assert.deepEqual(digest_job.creation_context, { agent_id: access.agent_id, session_id: "caller", session_type: "chat" });
  for (const [view, content] of [[revise, "Keep explicit conditions within this project"], [optimize, "Keep explicit conditions when making changes"]]) {
    const job = await jobs.read(view.job_id);
    await jobs.update(job.job_id, { status: "running", session_id: `memory-${job.kind}` });
    const tools = create_memory_session_tools({ jobs, provider }, job.job_id);
    const runtime = { agent_id: access.agent_id, session_id: `memory-${job.kind}`, session_type: "work", session_kind: MEMORY_SESSION_KIND };
    await tools.memory_sources.execute({}, runtime);
    await tools.memory_query.execute({ query: "conditions" }, runtime);
    await tools.memory_read.execute({ memory_id: initial.record.memory_id }, runtime);
    const source = job.sources[0];
    // 第二个任务使用原固定版本，应被并发提交校验拒绝，而不会覆盖修订。
    if (job.kind === "optimize") {
      await assert.rejects(tools.memory_stage.execute({ changes: [{ operation: "update", memory_id: initial.record.memory_id, expected_version: initial.record.version,
        content, source_ids: [source.source_id], source_excerpts: [{ source_id: source.source_id, excerpt: source.text }] }] }, runtime), /fixed optimization inventory/);
      continue;
    }
    await tools.memory_stage.execute({ changes: [{ operation: "update", memory_id: initial.record.memory_id, expected_version: initial.record.version,
      content, source_ids: [source.source_id], source_excerpts: [{ source_id: source.source_id, excerpt: source.text }] }] }, runtime);
    const staged = await jobs.read(job.job_id);
    const receipt = await provider.transactions.commit({ access, scope: "agent", commit_id: `job:${job.job_id}`, creation_context: job.creation_context, changes: memory_job_changes(staged) });
    assert.equal(receipt.changes[0].record.session_id, "caller");
    assert.equal(receipt.changes[0].record.created_at, initial.record.created_at);
    assert.equal(receipt.changes[0].record.content, content);
  }
  const refreshed = await service.optimize(caller, access, { scope: "agent", kind: "agreement" });
  for (const view of [refreshed, digest]) {
    const job = await jobs.read(view.job_id);
    const source = job.sources[0];
    await jobs.update(job.job_id, { status: "running", session_id: `final-${job.kind}` });
    const tools = create_memory_session_tools({ jobs, provider }, job.job_id);
    const runtime = { agent_id: access.agent_id, session_id: `final-${job.kind}`, session_type: "work", session_kind: MEMORY_SESSION_KIND };
    await tools.memory_sources.execute({}, runtime);
    await tools.memory_query.execute({ query: "conditions" }, runtime);
    const current = (await provider.read({ access, memory_id: initial.record.memory_id })).memory;
    if (job.kind === "optimize") await tools.memory_read.execute({ memory_id: current.memory_id }, runtime);
    const change = job.kind === "digest"
      ? { operation: "create", kind: "knowledge", title: "Bounded digest", content: "A bounded condition was observed" }
      : { operation: "update", memory_id: current.memory_id, expected_version: current.version, content: "Keep all explicit conditions within this project" };
    await tools.memory_stage.execute({ changes: [{ ...change, source_ids: [source.source_id], source_excerpts: [{ source_id: source.source_id, excerpt: source.text }] }] }, runtime);
    const staged = await jobs.read(job.job_id);
    const receipt = await provider.transactions.commit({ access, scope: "agent", commit_id: `job:${job.job_id}`, creation_context: job.creation_context,
      expected_scope_version: job.kind === "optimize" ? job.input_scope_version : undefined, changes: memory_job_changes(staged) });
    assert.equal(receipt.changes[0].record.session_id, "caller");
    assert.equal(receipt.changes[0].record.agent_id, access.agent_id);
    if (job.kind === "optimize") assert.equal(receipt.changes[0].record.created_at, initial.record.created_at);
    assert.equal("sources" in receipt.changes[0].record, false);
  }
});

test("background Task facts retain internal inputs and commit knowledge without a fabricated Session", async (context) => {
  const { root, provider } = await start(context);
  const access = { agent_id: "synthetic_agent", city_memory_available: true };
  const scope = { agent_id: access.agent_id, scope: "agent" };
  const signals = new MemorySignalStore(path.join(root, "background-signals")); await signals.initialize(); context.after(() => signals.dispose());
  const intake = new MemorySignalIntake(signals);
  const text = "Accepted a bounded artifact with an explicit condition; no causal explanation was verified";
  const source = capture_memory_source({ source_type: "task_fact", role: "agent", excerpt: text,
    locator: { event_id: "event", task_id: "task", item_id: "item" } }, text);
  const input = { ...scope, event_id: "event", event_type: "task_accepted", producer: "task", occurred_at: new Date().toISOString(),
    sources: [{ source_id: source.source_id, agent_id: access.agent_id, category: "task", role: "agent", text, bound_source: source }],
    source_boundary: "fixed Task acceptance fact", workspace_share_allowed: false };
  const signal = await intake.receive(input);
  assert.equal((await intake.receive(input)).signal_id, signal.signal_id);
  const planner = new MemoryDreamPlanner(signals, "synthetic-owner");
  assert.equal(await planner.plan(scope, access), undefined);
  await signals.mutate(scope, ledger => { ledger.enabled = true; });
  const batch = await planner.plan(scope, access);
  assert.equal(batch.input.sources[0].bound_source.source_type, "task_fact");
  const jobs = new MemoryJobStore(path.join(root, "background-jobs")); await jobs.initialize(); context.after(() => jobs.dispose());
  const job = await jobs.create({ ...batch.input, model: { downtown: "synthetic", id: "model" }, binding_id: "binding" });
  await jobs.update(job.job_id, { status: "running", session_id: "background-computation" });
  const runtime = { agent_id: access.agent_id, session_id: "background-computation", session_type: "work", session_kind: MEMORY_SESSION_KIND };
  const tools = create_memory_session_tools({ jobs, provider }, job.job_id);
  await tools.memory_sources.execute({}, runtime);
  await tools.memory_query.execute({ query: "artifact" }, runtime);
  await tools.memory_stage.execute({ changes: [{ operation: "create", kind: "knowledge", title: "Artifact condition", content: text,
    source_ids: [source.source_id], source_excerpts: [{ source_id: source.source_id, excerpt: text }] }] }, runtime);
  const staged = await jobs.read(job.job_id);
  const receipt = await provider.transactions.commit({ access, scope: "agent", commit_id: `job:${job.job_id}`, changes: memory_job_changes(staged) });
  assert.equal(receipt.changes[0].record.kind, "knowledge"); assert.equal(receipt.changes[0].record.agent_id, access.agent_id);
  assert.equal(receipt.changes[0].record.session_id, undefined); assert.equal("sources" in receipt.changes[0].record, false);
});

test("context checkpoint replaces the Turn baseline without storage and rejects cross-Block writes", () => {
  const baseline = { instruction_blocks: [], blocks: [
    { source: "instruction", name: "identity", content: "identity" },
    { source: "block", name: "example/core", content: "old constraints", position: "after_instruction" },
    { source: "session", name: "context", content: "session" },
  ] };
  StepInput.prototype.apply_context_updates.call({}, baseline, [{ source_block: "example", name: "update", content: "new", trust_level: "reference",
    checkpoint_block: { source: "block", name: "example/core", content: "complete current constraints", position: "before_session" } }]);
  assert.deepEqual(baseline.blocks.map(block => block.name), ["identity", "example/core", "context"]);
  assert.equal(baseline.blocks[1].position, "after_instruction"); assert.equal(baseline.blocks[1].content, "complete current constraints");
  assert.throws(() => StepInput.prototype.apply_context_updates.call({}, baseline, [{ source_block: "foreign", checkpoint_block: { source: "block", name: "example/core", content: "forged" } }]), /ownership/);
});
