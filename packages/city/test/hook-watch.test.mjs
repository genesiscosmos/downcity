/** 通过一个非内置、无日志的 Power 验证观察、串行与跨规则调度；不连接外部服务。 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Agent, City, LocalStorageProvider, Workspace } from "../bin/index.js";
import { generated_actions } from "../bin/generated/GeneratedActions.js";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";

async function until(read) {
  for (let count = 0; count < 400; count++) {
    const value = await read();
    if (value) return value;
    await delay(10);
  }
  assert.fail("missing hook transition");
}

test("Power 来源按声明绑定，同规则有序、其他规则并行，模型交接受限", async t => {
  const root = await mkdtemp(join(tmpdir(), "hook-watch-"));
  const streams = new Map();
  const inventory = { name: "inventory", title: "Stock", description: "Test stock feed", watches: {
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
  const city = new City({ name: "store", agents: [agent], storage: new LocalStorageProvider(root),
    workspaces: [new Workspace({ id: "demo", path: root })], powers: [inventory],
    runtime: { program_executor: async ({ data }) => {
      calls.push(data.id);
      if (data.id === "block") await gate.promise;
      return { kind: "done", value: data.fields.stock };
    } },
  }).host;
  t.after(async () => { gate.resolve(); await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.powers.settled();
  const rule = id => ({ id, workspace_id: "demo", on: { watch: "inventory.changed", sku: id },
    filter: { stock: 1 }, action: { id: "count", version: "1" } });
  const state = async id => (await agent.hooks.list()).find(item => item.id === id);
  const emit = (sku, id, stock = 1) => streams.get(sku).emit({ id, occurred_at: Date.now(), fields: { stock } });
  await assert.rejects(agent.hooks.save({ ...rule("a"), on: { watch: "inventory.changed" } }), /input_invalid/);
  await agent.hooks.save(rule("a"));
  await agent.hooks.save(rule("b"));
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
  await city.powers.remove("inventory");
  await until(async () => (await state("a")).state === "unavailable");
  await city.powers.add(inventory);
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
});

/** 另一个主体的规则只显示数量；确认前依赖变化时拒绝停用。 */
test("替换和停用共享程序须核对当前固定版本的引用", async t => {
  const root = await mkdtemp(join(tmpdir(), "hook-impact-"));
  const owner = new Agent({ id: "owner" });
  const other = new Agent({ id: "other" });
  const city = new City({ name: "shared", agents: [owner, other], workspaces: [new Workspace({ id: "demo", path: root })],
    storage: new LocalStorageProvider(root) }).host;
  t.after(async () => { await city.close(); await rm(root, { recursive: true, force: true }); });
  await city.powers.settled();
  const actions = generated_actions(city.generated, () => owner);
  const context = { agent: owner, session: { type: "chat", kind: "desktop" }, call: { abort_signal: new AbortController().signal } };
  const run = async (action, params) => {
    const entry = actions[`powers.${action}`];
    const input = entry.input_schema.zod.parse({ workspace_id: "demo", ...params });
    return (await entry.execute({ input, context })).data;
  };
  const source = { id: "gen_inventory", description: "stock", code: 'return { kind: "done", value: 1 };', reads: [] };
  await run("preview", { source, data: null });
  const ref = await run("activate", { source, expected_version: null });
  const rule = { id: "stock", workspace_id: "demo", on: { watch: "clock.daily", time: "10:30", timezone: "UTC" }, action: ref, paused: true };
  await owner.hooks.save(rule);
  const { impact } = await run("list", ref);
  assert.deepEqual(impact, { hooks: ["stock"], other_count: 0 });
  await other.hooks.save({ ...rule, id: "other_private" });
  const change = { id: ref.id, expected_version: ref.version, impact };
  await assert.rejects(run("disable", change), /impact_changed/);
  await assert.rejects(run("activate", { expected_version: ref.version, source, impact }), /impact_changed/);
  const refreshed = await run("list", ref);
  assert.deepEqual(refreshed.impact, { hooks: ["stock"], other_count: 1 });
  assert.equal((await run("disable", { ...change, impact: refreshed.impact })).disabled, true);
});
