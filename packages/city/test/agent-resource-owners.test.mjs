/** 资源配置与 Power 集合边界回归：配置排队后重检与 Power 集合固定，全部使用临时 root。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { City } from "../bin/index.js";
import { Power } from "../bin/power/index.js";
import { ResourceStore, ResourceService, ResourceCoordinator } from "../bin/local/index.js";

class FixturePower extends Power {
  name = "fixture";
}

test("Power membership guard fixes the owner collection until release without stopping calls", async () => {
  const city = new City();
  try {
    await city.powers.settled();
    const release = city.powers.guard_membership();
    assert.throws(() => city.powers.add(new FixturePower()), /resource_busy/);
    await assert.rejects(city.powers.remove("fixture"), /resource_busy/);
    assert.throws(() => city.powers.prepare([new FixturePower()]), /resource_busy/);
    release(); release();
    await city.powers.add(new FixturePower());
    assert.ok(city.powers.get("fixture"));
    await city.powers.remove("fixture");
  } finally { await city.close(); }
});

test("configuration queued behind deletion cannot save stale Agent binding", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-owner-config-"));
  const { agents, database } = new ResourceStore(root, true, false);
  agents.create({ agent_id: "target", name: "Target" });
  const coordinator = new ResourceCoordinator();
  const service = new ResourceService({ root_path: root, agents, coordinator, immutable: false, workspaces: null, agent_references: async () => [],
    power_configuration_agent_ids: (_power_id, config) => typeof config.agent_id === "string" ? [config.agent_id] : [],
  });
  try {
    let proceed;
    let entered;
    const entry = new Promise(resolve => { entered = resolve; });
    const remove = coordinator.mutate(async () => {
      entered(); await new Promise(resolve => { proceed = resolve; });
      agents.unregister("target", randomUUID());
      await fs.rename(path.join(root, "agents", "target"), path.join(root, "removed"));
    });
    await entry;
    const saved = service.config.call("config.power.set", { power_id: "fixture", config: { agent_id: "target" } });
    const rejected = assert.rejects(saved, error => error.code === "resource_not_found");
    proceed(); await remove; await rejected;
    await assert.rejects(fs.stat(path.join(root, "powers", "fixture", "config.toml")), { code: "ENOENT" });
  } finally { await service.dispose(); database.close(); await fs.rm(root, { recursive: true, force: true }); }
});
