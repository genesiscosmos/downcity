/** CLI 删除隔离回归：旧会话、损坏快照和外部引用都不影响 Agent 自有目录删除。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { AgentSessionDatabase } from "../../agent/bin/session/storage/agent-db/AgentSessionDatabase.js";

import { ResourceStore } from "../../city/bin/local/index.js";

const cli_path = fileURLToPath(new URL("../bin/downcity.js", import.meta.url));

test("CLI deletes an Agent with legacy history and preserves the associated Group, Block data and Shell snapshot", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-json-"));
  const call = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [cli_path, ...args, "--root", root, "--json"], { encoding: "utf8", env: { ...process.env, DC_PLATFORM_ROOT: root } });
    assert.equal(result.status, expected, result.stderr + result.stdout);
    assert.equal(result.stdout.trim().split("\n").length, 1, "诊断不能进入 stdout");
    return JSON.parse(result.stdout);
  };
  try {
    call(["agent", "create", "--name", "Fixture", "--id", "fixture"]);
    const session_id = randomUUID();
    const owner = new AgentSessionDatabase({ agent_id: "fixture", database_path: path.join(root, "agents", "fixture", "sessions.db"), allow_create: true });
    try {
      const row = owner.database.prepare("INSERT INTO sessions(session_id,type,kind,timezone,created_at,updated_at) VALUES (?,'chat','chat','UTC',1,1) RETURNING session_key").get(session_id);
      for (let sequence = 1; sequence <= 4; sequence++) owner.database.prepare("INSERT INTO messages(session_key,message_id,turn_id,sequence,role,state,created_at,updated_at) VALUES (?,?,?,?,'user',NULL,1,1)")
        .run(row.session_key, randomUUID(), `legacy-${sequence}`, sequence);
    } finally { owner.close(); }
    const group_store = new ResourceStore(root, true, false);
    try { group_store.groups.create({ group_id: "team", member_agent_ids: ["fixture"], model: { downtown: "test", id: "model" } }); }
    finally { group_store.close(); }
    const block_file = path.join(root, "blocks", "fixture_block", "data", "agents", "fixture", "record.txt");
    const shell_file = path.join(root, "workspaces", "shared", "shell", "broken", "snapshot.json");
    for (const [file, content] of [[block_file, "block record"], [shell_file, "{} trailing text"]]) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
    }
    const inspection = call(["agent", "inspect-delete", "fixture"]).data;
    assert.deepEqual(Object.keys(inspection).sort(), ["agent_id", "incarnation", "revision"]);
    assert.equal(call(["agent", "get", "fixture"]).data.agent.references[0].group_id, "team");
    const result = call(["agent", "delete", "fixture", "--yes", "--if-incarnation", inspection.incarnation]).data;
    assert.equal(result.deleted, true);
    assert.equal(result.operation.state, "completed");
    await assert.rejects(fs.stat(path.join(root, "agents", "fixture")), { code: "ENOENT" });
    assert.equal(await fs.readFile(block_file, "utf8"), "block record");
    assert.equal(await fs.readFile(shell_file, "utf8"), "{} trailing text");
    assert.deepEqual(call(["group", "list"]).data.items[0].member_agent_ids, []);
    const persisted = new ResourceStore(root, false, true);
    try { assert.deepEqual(persisted.groups.get("team").member_agent_ids, []); }
    finally { persisted.close(); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
