/** 资源配置与 Block 集合边界回归：配置排队后重检与 Block 集合固定，全部使用临时 root。 */
import { fixture_downtown } from "./helpers/FixtureDowntown.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { City } from "../bin/index.js";
import { ResourceStore, ResourceService, ResourceCoordinator } from "../bin/local/index.js";

class FixtureBlock {
  name = "fixture";
}

test("Block membership guard fixes the owner collection until release without stopping calls", async () => {
  const city = new City({ downtown: fixture_downtown(), name: "test" }).host;
  try {
    await city.blocks.settled();
    const release = city.blocks.guard_membership();
    assert.throws(() => city.blocks.add(new FixtureBlock()), /resource_busy/);
    await assert.rejects(city.blocks.remove("fixture"), /resource_busy/);
    assert.throws(() => city.blocks.prepare([new FixtureBlock()]), /resource_busy/);
    release(); release();
    await city.blocks.add(new FixtureBlock());
    assert.ok(city.blocks.get("fixture"));
    await city.blocks.remove("fixture");
  } finally { await city.close(); }
});

test("configuration queued behind deletion cannot save stale Agent binding", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-owner-config-"));
  const { agents, database } = new ResourceStore(root, true, false);
  agents.create({ agent_id: "target", name: "Target" });
  const coordinator = new ResourceCoordinator();
  const service = new ResourceService({ root_path: root, agents, coordinator, immutable: false, workspaces: null, agent_references: async () => [],
    block_configuration_agent_ids: (_block_id, config) => typeof config.agent_id === "string" ? [config.agent_id] : [],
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
    const saved = service.config.call("config.block.set", { block_id: "fixture", config: { agent_id: "target" } });
    const rejected = assert.rejects(saved, error => error.code === "resource_not_found");
    proceed(); await remove; await rejected;
    await assert.rejects(fs.stat(path.join(root, "blocks", "fixture", "config.toml")), { code: "ENOENT" });
  } finally { await service.dispose(); database.close(); await fs.rm(root, { recursive: true, force: true }); }
});
