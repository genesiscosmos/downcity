/** 在无网络的临时 City 中验证 Agent 删除先收口真实会话，再移除自有存储。 */
import { fixture_downtown } from "../../../city/test/helpers/FixtureDowntown.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Agent, Group } from "@downcity/agent";
import { City, LocalStorageProvider, Workspace } from "@downcity/city";
import { ResourceService, ResourceCoordinator, ResourceStore } from "@downcity/city/local";
import { TaskBlock } from "../bin/task/TaskBlock.js";
import { MemoryBlock } from "../bin/memory/MemoryBlock.js";
import { MessengerBlock } from "../bin/messenger/MessengerBlock.js";

test("deletion stops both active Sessions with Blocks loaded and preserves a same-name replacement on retry", { timeout: 10000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-online-"));
  const { agents, database, groups } = new ResourceStore(root, true, false);
  agents.create({ agent_id: "target", name: "Target" });
  const running = Promise.withResolvers();
  const signals = [];
  const model = { id: "fixture", stream: async (_call, signal) => new ReadableStream({ start(controller) {
    signals.push(signal);
    signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    if (signals.length === 2) running.resolve();
  } }) };
  const agent = new Agent({ id: "target", model });
  const workspace = new Workspace({ id: "shared", path: root, data_root_path: path.join(root, "workspace_runtime") });
  const messenger = new MessengerBlock();
  const city = new City({ downtown: fixture_downtown(), block_host: { channel_instances: new WeakSet([messenger]) }, name: "test", storage: new LocalStorageProvider(root), agents: [agent], workspaces: [workspace] }).host;
  let service;
  try {
    await city.blocks.add(new TaskBlock());
    await city.blocks.add(new MemoryBlock({ platform_root_path: root }));
    await city.blocks.add(messenger);
    groups.create({ group_id: "team", member_agent_ids: ["target"] });
    const group = new Group({ id: "team", members: [agent] });
    city.groups.add(group);
    const group_session = await group.sessions.create();
    await group_session.prompt({ query: "Keep this conversation" });
    const coordinator = new ResourceCoordinator();
    service = new ResourceService({ root_path: root, agents, coordinator, immutable: false, workspaces: null, agent_references: async () => [],
      host: { city, release_agent: async () => {}, invalidate: () => {}, sync_groups: async () => {
        const config = groups.get("team");
        city.groups.add(new Group({ id: config.group_id, members: config.member_agent_ids.map(id => city.agents.get(id)) }));
      } },
    });
    const inspection = await service.agents.deletion.inspect("target");
    const input = { actor: { kind: "user", user_id: "local" }, query: "Wait for cancellation" };
    const sessions = await Promise.all([agent.sessions.create({ workspace }), agent.sessions.create({ workspace })]);
    const turns = await Promise.all(sessions.map(session => session.prompt(input)));
    await running.promise;
    const operation_id = randomUUID();
    const deleted = await service.agents.deletion.execute("target", inspection.revision, operation_id, inspection.incarnation);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.operation.state, "completed");
    assert.equal(signals.every(signal => signal.aborted), true);
    assert.deepEqual((await Promise.all(turns.map(turn => turn.finished))).map(result => result.success), [false, false]);
    await assert.rejects(sessions[0].prompt(input), { name: "SessionPromptNotAcceptedError" });
    assert.equal(city.workspaces.get(workspace.id), workspace);
    assert.equal(city.agents.get("target"), null);
    assert.equal(agents.get("target"), null);
    const remaining_group = city.groups.get("team");
    assert.deepEqual(remaining_group.members, []);
    assert.equal((await remaining_group.sessions.list())[0].id, group_session.id);
    const history = await remaining_group.get_session_store().session(group_session.id).list_messages_page();
    assert.equal(history.messages[0].text, "Keep this conversation");
    const reopened = await remaining_group.sessions.create();
    await assert.rejects(reopened.prompt({ query: "Unsendable" }), /Add a Group member/);
    agents.create({ agent_id: "target", name: "Replacement" });
    city.agents.add(new Agent({ id: "target" }));
    await service.agents.deletion.execute("target", undefined, operation_id);
    assert.equal(agents.get("target").name, "Replacement");
    assert.ok(city.agents.get("target"));
    assert.notEqual((await service.agents.deletion.inspect("target")).incarnation, inspection.incarnation);
  } finally {
    await service?.dispose();
    await city.close();
    database.close(); await fs.rm(root, { recursive: true, force: true });
  }
});
