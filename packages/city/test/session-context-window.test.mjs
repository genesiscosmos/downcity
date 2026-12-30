/** 跨层会话窗口策略。用真实 Session 和本地模型流验证普通请求、摘要与本地配置。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Agent, local_user_prompt_actor as user } from "@downcity/agent";
import { resolve_context_window } from "@downcity/type";
import { MockModelClient } from "../../agent/scripts/ModelClientMock.mjs";
import { City } from "../bin/index.js";
import { LocalSettingRepository, ResourceCoordinator, ResourceService, ResourceStore } from "../bin/local/index.js";

/** 以请求完成后的窗口为准，避免只测配置投影。 */
async function check_window(session, expected, query = "继续") {
  const result = await (await session.prompt({ actor: user, query })).finished;
  assert.equal(result.success, true, String(result.error));
  assert.equal((await session.status()).context_usage.context_window, expected);
}

function model_client(id, on_request = () => {}) {
  const client = new MockModelClient({ id, context_window: 1_000_000, generate(call) {
    on_request(call);
    return { text: "完成", usage: { input_tokens: 1, output_tokens: 1 } };
  } });
  client.model_reference = { id, downtown: "test" };
  client.binding_id = "account";
  return client;
}

test("最近的显式策略生效，独立选模、新旧会话和其他 Agent 各自继承", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test", context_window: 272_000 }).host;
  try {
    const agent = city.agents.add(new Agent({ id: "writer", model: model_client("default"), resolve_model: ({ id }) => model_client(id) }));
    const other = city.agents.add(new Agent({ id: "reader", model: model_client("default") }));
    const selected = await agent.sessions.create();
    const sibling = await agent.sessions.create();
    const outside = await other.sessions.create();
    await selected.set({ model: { source: "custom@test" } });
    await check_window(selected, 272_000);
    agent.set({ context_window: 400_000 });
    city.set({ context_window: 128_000 });
    await check_window(selected, 400_000);
    await check_window(sibling, 400_000);
    await check_window(outside, 128_000);
    await selected.set({ context_window: 200_000 });
    agent.set({ context_window: "auto" });
    await check_window(selected, 200_000);
    await check_window(sibling, 1_000_000);
    agent.set({ context_window: null });
    await check_window(sibling, 128_000);
    await check_window(await agent.sessions.create(), 128_000);
    assert.equal(sibling.get("context_window"), undefined);
    await selected.set({ context_window: "auto" });
    assert.equal(agent.sessions.release(selected.id), true);
    const restored = await agent.sessions.get(selected.id);
    assert.equal(restored.get("context_window"), "auto");
    const forked = await restored.fork();
    await restored.set({ context_window: null });
    await check_window(restored, 128_000);
    await check_window(forked, 1_000_000);
    assert.equal(forked.get("context_window"), "auto");
    assert.equal(restored.get("model").id, "custom");
    city.set({ context_window: 2_000_000 });
    await check_window(restored, 1_000_000);
    city.set({ context_window: null });
    assert.deepEqual(resolve_context_window(agent.context_windows), { source: "model", limit: undefined });
    assert.throws(() => city.set({ context_window: 0 }), /context_window_invalid/);
    assert.throws(() => agent.set({ context_window: "128000" }), /context_window_invalid/);
  } finally { await city.close(); }
});

test("当前 Turn 保留 1M 快照，City 降至 272K 后下一轮先压缩 600K 历史", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const calls = [];
  const model = model_client("default", call => {
    calls.push(JSON.stringify(call.messages));
    city.set({ context_window: 272_000 });
  });
  try {
    const agent = city.agents.add(new Agent({ id: "writer", model }));
    const session = await agent.sessions.create();
    await session.rename("长历史");
    await check_window(session, 1_000_000, "文".repeat(600_000));
    calls.length = 0;
    await check_window(session, 272_000);
    assert.equal(session.get("context_window"), undefined);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /context summarization assistant/);
    assert.ok(calls[0].length > 600_000);
    assert.match(calls[1], /session-context-summary/);
    assert.ok(calls[1].length < 250_208);
  } finally { await city.close(); }
});

test("本地 City 与 Agent 分开保存，窗口更新不解析模型或覆盖已有绑定", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "city-session-window-"));
  const store = new ResourceStore(root, true, false);
  const settings = new LocalSettingRepository(store.database);
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  const changes = [];
  const service = new ResourceService({ root_path: root, agents: store.agents, coordinator: new ResourceCoordinator(),
    immutable: false, workspaces: store.workspaces, agent_references: async () => [],
    host: { city, resolve_model: () => assert.fail("unexpected catalog request"), invalidate: change => changes.push(change) } });
  try {
    const model = model_client("default");
    const execution = { model: model.model_reference, binding_id: model.binding_id, reasoning_effort: "high" };
    store.agents.create({ agent_id: "writer", name: "Writer", execution });
    const agent = city.agents.add(new Agent({ id: "writer", model }));
    settings.context_window = 272_000;
    city.set({ context_window: settings.context_window });
    await service.agents.set_context_window(agent.id, "auto");
    assert.deepEqual(agent.context_windows, { city: 272_000, agent: "auto" });
    assert.equal(agent.model, model);
    const reopened = new ResourceStore(root, false, false);
    try {
      assert.equal(new LocalSettingRepository(reopened.database).context_window, 272_000);
      assert.deepEqual(reopened.agents.get(agent.id).execution, { ...execution, context_window: "auto" });
    } finally { reopened.close(); }
    await service.agents.set_context_window(agent.id, 64_000);
    assert.equal(agent.context_windows.agent, 64_000);
    await service.agents.set_context_window(agent.id, null);
    assert.equal(agent.context_windows.agent, undefined);
    assert.deepEqual(store.agents.get(agent.id).execution, execution);
    assert.equal(changes.length, 3);
    settings.context_window = undefined;
    assert.equal(settings.context_window, undefined);
  } finally {
    await service.dispose();
    await city.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
