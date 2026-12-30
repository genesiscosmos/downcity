/** 临时 City、真实 Worker 与 SQLite：核对审批的差异和最终记录，覆盖隔离、冲突及撤权。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { session_call_context } from "@downcity/type";
import { Agent, City, LocalStorageProvider, Workspace } from "../bin/index.js";
import { project_actions } from "../bin/block/projects/ProjectActions.js";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";
import { project, fixtures, inputs } from "../examples/inventory.mjs";

const ok = result => { assert.equal(result.success, true, result.error); return result.data; };
const allow = async () => ({ approved: true });
const id = project.name;

test("库存工程：预览、授权、批准变更、竞争写入、恢复与同名重装", async t => {
  const root = await mkdtemp(join(tmpdir(), "project-records-"));
  let host, city;
  let version;
  const open = async () => {
    await city?.close();
    const model = new MockModelClient({ id: "local", generate: async () => ({ text: "ok" }) });
    const agents = ["ada", "bob"].map(id => new Agent({ id, model }));
    const workspaces = ["alpha", "beta"].map(id => new Workspace({ id, path: root }));
    city = new City({ downtown: fixture_downtown(), name: "fixture", agents, workspaces, storage: new LocalStorageProvider(root) });
    host = city.host;
    await city.start();
    return async (a, w) => {
      const agent = agents[a];
      const workspace = workspaces[w];
      const session = await agent.sessions.create({ workspace });
      const management = project_actions(host.projects, () => agent);
      const manage = async (name, args) => {
        const entry = management[`blocks.${name}`];
        const input = entry.input_schema.zod.parse({ workspace_id: workspace.id, id, ...args });
        return ok(await entry.execute({ input, context: { agent, call: { abort_signal: new AbortController().signal } } }));
      };
      return {
        agent, manage,
        async grant(actions) {
          const { generation } = await manage("grants", { version });
          return actions.length ? manage("grant", { generation, version, actions }) : manage("revoke", { generation, version });
        },
        call(action, payload, request = allow, tool_call_id = randomUUID()) {
          return host.block_runtime.run_action({ block: id, action, payload, site: {
            agent_id: agent.id, workspace, session_id: session.id, ...session_call_context(session),
            turn_id: "turn", tool_call_id, interactions: { approval: { request }, redact_secret_values: value => value },
          } });
        },
      };
    };
  };
  t.after(async () => { await city?.close(); await rm(root, { recursive: true, force: true }); });
  const warnings = t.mock.method(console, "warn");
  const actor = await open();
  const malformed = { ...project, files: { "index.ts": project.files["index.ts"].replace('query: "get"', 'query: "create"') } };
  await assert.rejects(city.blocks.preview({ project: malformed, inputs, fixtures }), /project_view_action_invalid/);
  const wrong_target = { ...project, files: { "index.ts": project.files["index.ts"].replace('items.put(input)', 'items.put({ ...input, sku: "C" })').replace('items.get(input.sku)', 'items.get("C")') } };
  await assert.rejects(city.blocks.preview({ project: wrong_target, inputs, fixtures }), /invalid form target/);
  const preview = await city.blocks.preview({ project, inputs, fixtures });
  version = preview.version;
  const invalid = { ...project, files: { "index.ts": project.files["index.ts"].replace('"items.put"', '"unknown.put"') } };
  await assert.rejects(city.blocks.preview({ project: invalid, inputs, fixtures }), /project_unknown_resource/);
  await assert.rejects(city.blocks.preview({ project, inputs, fixtures: { items: [...fixtures.items, ...fixtures.items] } }), /project_fixture_duplicate/);
  await assert.rejects(city.blocks.preview({ project, inputs: { ...inputs, create: { ...inputs.create, quantity: -1 } }, fixtures }));
  assert.equal(preview.changes.adjust.before.quantity, 12);
  assert.equal(preview.changes.adjust.after.quantity, 9);
  assert.equal(preview.outputs.get.data.quantity, 12);
  const install = () => city.blocks.install({ project, approved_version: version });
  await install();
  const page = host.projects.page_catalog()[0];
  assert.deepEqual(page.contract.views, preview.page.views);
  const local = { check: workspace => assert.equal(workspace, "alpha"), confirm: async () => true };
  const invoke = (op, fields, port = local) => host.projects.page_call(id, { op, workspace_id: "alpha", generation: page.generation, ...fields }, port);
  const { expected, token: absent } = await invoke("status");
  assert.equal(absent, null);
  await assert.rejects(invoke("grant", { expected }, { ...local, confirm: async () => false }), /cancelled/);
  const { token } = await invoke("grant", { expected });
  const query = { token, action: "get", input: inputs.get };
  await assert.rejects(invoke("run", { ...query, workspace_id: "beta" }, { check() {} }), /grant_required/);
  const ada = await actor(0, 0);
  const bob = await actor(1, 0);
  const other = await actor(0, 1);
  const actions = ["get", "adjust", "create"];
  const read = async caller => ok(await caller.call("get", inputs.get));
  assert.match((await ada.call("get", inputs.get)).error, /grant_required/);
  await ada.grant(actions);
  await assert.rejects(ada.agent.hooks.save({ id: "issue_goods", workspace_id: "alpha",
    on: { watch: "clock.daily", time: "10:30", timezone: "UTC" },
    action: { block: id, action: "adjust", version, input: inputs.adjust } }), /hook_executor_unavailable/);
  await bob.grant(["get"]);
  await other.grant(["get"]);
  const subscribe = (name, target) => `export default subscribe({
    name: "${name}", description: "Confirmed inventory change",
    on: inventory.events.adjusted({ version: "${target}" }),
    execute({ event }) { return event.key; }
  })`;
  await assert.rejects(ada.agent.subscriptions.add(subscribe("wrong", "uninstalled"), "alpha"), /hook_watch_input_invalid/);
  await ada.agent.subscriptions.add(subscribe("changed", version), "alpha");
  await ada.agent.subscriptions.add(subscribe("elsewhere", version), "beta");
  await bob.agent.subscriptions.add(subscribe("changed", version), "alpha");
  assert.equal(await read(ada), null);
  ok(await ada.call("create", fixtures.items[0]));
  assert.equal((await read(bob)).quantity, 12);
  assert.equal(await read(other), null);
  assert.match((await bob.call("adjust", inputs.adjust)).error, /grant_required/);
  assert.equal((await ada.call("adjust", inputs.adjust, async () => ({ approved: true, auto_approved: true }))).success, false);
  assert.equal((await ada.call("adjust", inputs.adjust, async () => ({ approved: false }))).success, false);
  assert.equal((await ada.call("adjust", { sku: "A", delta: -13 })).success, false);
  assert.equal((await ada.call("adjust", inputs.adjust, allow, null)).success, false);
  assert.equal((await read(bob)).quantity, 12);
  let operation_id;
  let prompts = 0;
  const approve = async input => {
    prompts++;
    assert.equal(input.require_user, true);
    const plan = input.payload.validated_input;
    assert.deepEqual([plan.before.quantity, plan.after.quantity], [12, 9]);
    operation_id = plan.operation_id;
    return allow();
  };
  const losing = await ada.call("adjust", inputs.adjust, async () => {
    ok(await ada.call("adjust", inputs.adjust, approve, "winner"));
    return allow();
  });
  assert.match(losing.error, /project_conflict/);
  assert.equal(prompts, 1);
  assert.equal(ok(await ada.call("adjust", inputs.adjust, approve, "winner")).already_committed, true);
  assert.equal(prompts, 1);
  // 失败、竞争落败和回执重放均不产生第二次事件；同工作区只读授权也不能接收写入事件。
  assert.deepEqual((await ada.agent.subscriptions.get("changed")).runs.map(run => run.occurrence), [operation_id]);
  assert.deepEqual((await ada.agent.subscriptions.get("elsewhere")).runs, []);
  assert.deepEqual((await bob.agent.subscriptions.get("changed")).runs, []);
  const revoked = await ada.call("adjust", inputs.adjust, async () => { await ada.grant([]); return allow(); });
  assert.equal(revoked.success, false);
  assert.equal((await read(bob)).quantity, 9);
  const before = await invoke("run", query);
  assert.equal(before.quantity, 9);
  const write = { token, action: "set_minimum", input: inputs.set_minimum, before };
  await assert.rejects(invoke("run", write, { ...local, confirm: async () => false }), /cancelled/);
  assert.equal((await read(bob)).minimum, 10);
  await invoke("run", write);
  assert.equal((await read(bob)).minimum, 8);
  await assert.rejects(invoke("run", write), /conflict/);
  // 审批期间撤权不得提交已经算好的变动。
  await assert.rejects(invoke("run", { ...write, before: await invoke("run", query), input: { sku: "A", minimum: 7 } },
    { ...local, confirm: async () => { await invoke("revoke", { token }); return true; } }), /catalog_changed/);
  assert.equal(ok(await bob.call("get", inputs.get)).minimum, 8);
  await assert.rejects(invoke("run", query), /grant_required/);
  await invoke("grant", { expected: (await invoke("status")).expected });
  const resumed = await (await open())(0, 0);
  await assert.rejects(invoke("run", query), /expired/);
  page.generation = host.projects.page_catalog()[0].generation;
  assert.ok((await invoke("status")).token);
  assert.equal((await resumed.manage("receipt", { operation_id })).key, "A");
  await resumed.grant(actions);
  assert.equal((await read(resumed)).quantity, 9);
  const revised = { ...project, files: { ...project.files, "README.md": "Inventory v2" } };
  const update = await city.blocks.preview({ project: revised, inputs, fixtures });
  let upgrading;
  const stale = await resumed.call("adjust", inputs.adjust, async () => {
    upgrading = city.blocks.update({ project: revised, expected_version: version, approved_version: update.version, affected_rules: 3 });
    await upgrading;
    return allow();
  });
  assert.ok(upgrading);
  await upgrading;
  assert.equal(stale.success, false);
  assert.match((await resumed.call("get", inputs.get)).error, /grant_required/);
  await assert.rejects(invoke("status"), /expired/);
  page.generation = host.projects.page_catalog()[0].generation;
  assert.equal((await invoke("status")).token, null);
  version = update.version;
  await resumed.grant(actions);
  assert.equal((await read(resumed)).quantity, 9);
  await city.blocks.remove({ id, expected_version: version, affected_rules: 0 });
  await city.blocks.install({ project: revised, approved_version: version });
  await resumed.grant(actions);
  assert.equal(await read(resumed), null);
  assert.equal(warnings.mock.calls.some(call => String(call.arguments[0]).startsWith("[Block] inventory:")), false);
});
