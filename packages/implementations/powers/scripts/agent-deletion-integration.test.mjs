/** Agent 删除与真实 Task/Memory/Messenger owner 的隔离集成；不启动服务或连接平台。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Agent } from "@downcity/agent";
import { City, LocalStorageProvider } from "@downcity/city";
import { ResourceService, ResourceCoordinator, AgentRepository, collect_power_agent_owners, create_agent_lifecycle_owner, create_shell_agent_owner } from "@downcity/city/local";
import { TaskPower } from "../bin/task/TaskPower.js";
import { MemoryPower } from "../bin/memory/MemoryPower.js";
import { MessengerPower } from "../bin/messenger/MessengerPower.js";

test("real online owners admit empty Agent deletion, then preserve a same-name replacement on recovery", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-online-"));
  const agents = new AgentRepository(root);
  agents.create({ agent_id: "target", name: "Target" });
  const city = new City({ storage: new LocalStorageProvider(root), agents: [new Agent({ id: "target" })] });
  let service;
  try {
    await city.powers.add(new TaskPower());
    await city.powers.add(new MemoryPower({ platform_root_path: root }));
    await city.powers.add(new MessengerPower());
    const coordinator = new ResourceCoordinator();
    service = new ResourceService({ root_path: root, agents, coordinator, immutable: false, workspaces: null, agent_references: async () => [],
      agent_deletion_owners: [...collect_power_agent_owners(city), create_agent_lifecycle_owner(root, agents, city), create_shell_agent_owner(root, city)],
      host: { city, release_agent: async () => {}, invalidate: () => {} },
    });
    const inspection = await service.agents.deletion.inspect("target");
    assert.equal(inspection.status, "ready", JSON.stringify(inspection));
    const operation_id = randomUUID();
    const deleted = await service.agents.deletion.execute("target", inspection.revision, operation_id, inspection.incarnation);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.operation.state, "completed");
    assert.equal(city.agents.get("target"), null);
    assert.equal(agents.get("target"), null);
    agents.create({ agent_id: "target", name: "Replacement" });
    city.agents.add(new Agent({ id: "target" }));
    await service.agents.deletion.execute("target", undefined, operation_id);
    assert.equal(agents.get("target").name, "Replacement");
    assert.ok(city.agents.get("target"));
    assert.equal((await service.agents.deletion.inspect("target")).status, "ready");
  } finally {
    await service?.dispose();
    await city.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
