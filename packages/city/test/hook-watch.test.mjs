/** 通过一个非内置、无日志的 Block 验证观察、串行与跨规则调度；不连接外部服务。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Agent, City, LocalStorageProvider, Workspace } from "../bin/index.js";
import { project_actions } from "../bin/block/projects/ProjectActions.js";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";

async function until(read) {
  for (let count = 0; count < 400; count++) {
    const value = await read();
    if (value) return value;
    await delay(10);
  }
  assert.fail("missing hook transition");
}

test("Block 来源按声明绑定，同规则有序、其他规则并行，模型交接受限", async t => {
  const root = await mkdtemp(join(tmpdir(), "hook-watch-"));
  const streams = new Map();
  const inventory = { name: "inventory", title: "Stock", description: "Test stock feed", events: {
    changed: {
      description: "changes",
      input: { type: "object", required: ["sku"], properties: { sku: { type: "string" } }, additionalProperties: false },
      output: { type: "object", required: ["stock"], properties: { stock: { type: "integer" } } },
      start(source) {
        streams.set(source.input.sku, source);
        return () => streams.delete(source.input.sku);
      },
    },
  } };
  const gate = Promise.withResolvers();
  const calls = [];
  const model = new MockModelClient({ id: "local", generate: async () => ({ text: "ok" }) });
  const agent = new Agent({ id: "host", model });
  const storage = new LocalStorageProvider(root);
  const city = new City({ downtown: fixture_downtown(), name: "store", agents: [agent], storage,
    workspaces: [new Workspace({ id: "demo", path: root })], blocks: [inventory],
    runtime: { program_executor: async ({ data }) => {
      calls.push(data.id);
      if (data.id === "block") await gate.promise;
      return { kind: "done", value: data.fields.stock };
    } },
  }).host;
  t.after(async () => { gate.resolve(); await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.blocks.settled();
  const rule = id => ({ id, workspace_id: "demo", on: { watch: "inventory.changed", sku: id },
    filter: { stock: 1 }, action: { id: "count", version: "1" } });
  const state = async id => (await agent.hooks.list()).find(item => item.id === id);
  const emit = (sku, id, stock = 1) => streams.get(sku).emit({ id, occurred_at: Date.now(), fields: { stock } });
  await assert.rejects(agent.hooks.save({ ...rule("a"), on: { watch: "inventory.changed" } }), /input_invalid/);
  await agent.hooks.save(rule("a"));
  await agent.hooks.save(rule("b"));
  const hook_scope = storage.open_scope(["agents", agent.id, "hooks"]);
  const definitions = (await hook_scope.files.read_directory(".")).filter(entry => entry.name.endsWith(".toml")).map(entry => entry.name).sort();
  assert.deepEqual(definitions, ["a.toml", "b.toml"]);
  const definition_text = (await hook_scope.files.read_file("a.toml")).toString("utf8");
  assert.match(definition_text, /\[on\]/u);
  assert.doesNotMatch(definition_text, /runs|cursor|request_id/u);
  await emit("a", "block");
  await until(() => calls.includes("block"));
  await emit("a", "later");
  await emit("b", "filtered", 0);
  await emit("b", "other");
  await until(async () => (await state("b")).runs[0].status === "done");
  assert.deepEqual(calls, ["block", "other"]);
  assert.equal((await state("a")).activity.pending, 1);
  assert(!("snapshot" in (await state("a")).runs[0]));
  gate.resolve();
  await until(async () => (await state("a")).runs[0].status === "done");
  assert.deepEqual(calls, ["block", "other", "later"]);
  assert.equal((await state("a")).activity.model_turns, 0);
  await city.blocks.remove("inventory");
  await until(async () => (await state("a")).state === "unavailable");
  await city.blocks.add(inventory);
  await until(async () => (await state("a")).state === "watching" && streams.has("a"));
  await agent.hooks.save({ ...rule("c"), model_turns_per_hour: 1, action: "Report stock" });
  await emit("c", "first");
  await emit("c", "second");
  await until(async () => (await state("c")).runs[0].status === "failed");
  const limited = await state("c");
  assert.equal(limited.runs[1].status, "done");
  assert.equal(limited.runs[0].error, "hook_model_budget_exhausted");
  assert.equal(limited.activity.model_turns, 1);
  assert.equal(limited.activity.failures, 1);

  // 同一 Watch 直接交给普通 Action，业务返回值即使形似交接也不能启动模型。
  const received = [];
  const capture = { access: "read", description: "Capture stock", execute: async ({ input, context }) => {
    received.push([context.agent.id, context.workspace.id, input]);
    return { success: true, data: { kind: "ask", instruction: "external data", data: null } };
  } };
  const target = { name: "gen_counter", title: "Counter", version: "v1", description: "Count",
    actions: { capture, confirm: { ...capture, approval: "always" } } };
  await city.blocks.add(target);
  const action = { block: target.name, action: "capture", version: "v1" };
  for (const patch of [{ version: "v2" }, { action: "missing" }, { action: "confirm" }]) {
    await assert.rejects(agent.hooks.save({ ...rule("d"), action: { ...action, ...patch } }), /hook_executor_unavailable/);
  }
  await agent.hooks.save({ ...rule("d"), action });
  await emit("d", "event");
  await until(async () => (await state("d")).runs[0]?.status === "done");
  assert.equal((await state("d")).activity.model_turns, 0);
  assert.equal(received[0][2].id, "event");
  await agent.hooks.save({ ...rule("e"), action: { ...action, input: null } });
  await emit("e", "fixed");
  await until(async () => (await state("e")).runs[0]?.status === "done");
  assert.deepEqual(received[1], ["host", "demo", null]);
  await city.blocks.remove(target.name);
  await city.blocks.add({ ...target, version: "v2" });
  assert.equal((await state("d")).state, "unavailable");
  assert.equal(received.length, 2);
});

/** 另一个主体的规则只显示数量；确认前依赖变化时拒绝停用。 */
test("替换和停用共享程序须核对当前固定版本的引用", async t => {
  const root = await mkdtemp(join(tmpdir(), "hook-impact-"));
  const owner = new Agent({ id: "owner" });
  const other = new Agent({ id: "other" });
  const city = new City({ downtown: fixture_downtown(), name: "shared", agents: [owner, other], workspaces: [new Workspace({ id: "demo", path: root })],
    storage: new LocalStorageProvider(root) }).host;
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.blocks.settled();
  const actions = project_actions(city.projects, () => owner);
  const context = { agent: owner, city, session: { type: "chat", kind: "desktop" }, call: { abort_signal: new AbortController().signal } };
  const run = async (action, params) => {
    const entry = actions[`blocks.${action}`];
    const input = entry.input_schema.zod.parse({ workspace_id: "demo", ...params });
    return (await entry.execute({ input, context })).data;
  };
  const project = { name: "inventory", files: { "src/block.ts": `
    export const actions = {
      count: { access: "read", description: "Stock", async execute({ input }) { return { success:true, data:input }; } },
      empty: { access: "read", description: "Empty", async execute() { return { success:true, data:false }; } },
    };` } };
  const inputs = { count: 1, empty: null };
  await assert.rejects(run("preview", { project, inputs: { count: 1 } }), /action_mismatch/);
  const preview = await run("preview", { project, inputs });
  assert.equal(preview.outputs.count.data, 1);
  assert.equal(preview.outputs.empty.data, false);
  const installed = await run("install", { project });
  const ref = { block: installed.block, version: installed.version, action: "count" };
  const rule = { id: "stock", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "UTC" }, action: ref };
  await owner.hooks.save(rule);
  const lookup = { id: ref.block, version: ref.version };
  const { impact, blocks } = await run("list", lookup);
  assert.deepEqual(blocks, [{ block: project.name, version: ref.version, source: "project", execution: "worker", actions: ["count", "empty"], events: [] }]);
  assert.deepEqual(impact, { hooks: ["stock"], other_count: 0 });
  await other.hooks.save({ ...rule, id: "other_private", paused: true });
  const change = { id: ref.block, expected_version: ref.version, impact };
  await assert.rejects(run("disable", change), /impact_changed/);
  await assert.rejects(run("update", { expected_version: ref.version, project, impact }), /impact_changed/);
  const refreshed = await run("list", lookup);
  assert.deepEqual(refreshed.impact, { hooks: ["stock"], other_count: 1 });
  assert.equal((await run("disable", { ...change, impact: refreshed.impact })).disabled, true);
  assert.equal(city.blocks.get(ref.block), null);
  await run("enable", lookup);
  const next = { ...project, files: { "src/block.ts": project.files["src/block.ts"].replace("empty:", "changed:") } };
  const update = { project: next, expected_version: ref.version, impact: refreshed.impact };
  await assert.rejects(run("update", update), /preview_required/);
  await run("preview", { project: next, inputs: { count: 1, changed: {} } });
  const replacement = await run("update", update);
  assert.deepEqual(replacement.actions.sort(), ["changed", "count"]);
  assert.equal((await owner.hooks.list())[0].state, "unavailable");
  await assert.rejects(run("update", update), /version_conflict/);
  await run("remove", { id: ref.block, expected_version: replacement.version });
  await assert.rejects(run("enable", { id: ref.block, version: replacement.version }), /version_conflict/);
  assert.deepEqual((await run("list", lookup)).entries[0].project, project);
});
