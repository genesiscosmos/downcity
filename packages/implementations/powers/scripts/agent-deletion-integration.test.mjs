/** 在无网络的临时 City 中验证 Agent 删除先收口真实会话，再移除自有存储。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Agent } from "@downcity/agent";
import { City, LocalStorageProvider, Workspace } from "@downcity/city";
import { ResourceService, ResourceCoordinator, AgentRepository } from "@downcity/city/local";
import { TaskPower } from "../bin/task/TaskPower.js";
import { MemoryPower } from "../bin/memory/MemoryPower.js";
import { MessengerPower } from "../bin/messenger/MessengerPower.js";

test("deletion stops both active Sessions with Powers loaded and preserves a same-name replacement on retry", { timeout: 10000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-online-"));
  const agents = new AgentRepository(root);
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
  const city = new City({ storage: new LocalStorageProvider(root), agents: [agent], workspaces: [workspace] });
  let service;
  try {
    await city.powers.add(new TaskPower());
    await city.powers.add(new MemoryPower({ platform_root_path: root }));
    await city.powers.add(new MessengerPower());
    const coordinator = new ResourceCoordinator();
    service = new ResourceService({ root_path: root, agents, coordinator, immutable: false, workspaces: null, agent_references: async () => [],
      host: { city, release_agent: async () => {}, invalidate: () => {} },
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
    agents.create({ agent_id: "target", name: "Replacement" });
    city.agents.add(new Agent({ id: "target" }));
    await service.agents.deletion.execute("target", undefined, operation_id);
    assert.equal(agents.get("target").name, "Replacement");
    assert.ok(city.agents.get("target"));
    assert.notEqual((await service.agents.deletion.inspect("target")).incarnation, inspection.incarnation);
  } finally {
    await service?.dispose();
    await city.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
