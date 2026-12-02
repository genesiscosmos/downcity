/** CLI 删除证据隔离回归：四个历史 Turn 缺日志，stdout 仍严格为一个 JSON，Agent 保留。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { AgentSessionDatabase } from "../../agent/bin/session/storage/agent-db/AgentSessionDatabase.js";

const cli_path = fileURLToPath(new URL("../bin/downcity.js", import.meta.url));

test("unknown Turn identities survive CLI JSON inspection without a synthetic host blocker", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-deletion-json-"));
  const call = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [cli_path, ...args, "--root", root, "--json"], { encoding: "utf8" });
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
    const inspection = call(["agent", "inspect-delete", "fixture"]).data;
    assert.equal(inspection.status, "needs_review");
    assert.equal(inspection.findings.length, 4);
    assert.ok(inspection.findings.every(finding => finding.kind === "unknown_turn" && finding.details.session_id === session_id
      && finding.details.turn_id.startsWith("legacy-") && finding.details.reason === "completion_record_missing"));
    const denied = call(["agent", "delete", "fixture", "--yes"], 4);
    assert.equal(denied.error.code, "needs_review");
    assert.ok(denied.error.details.operation_id);
    assert.equal(inspection.findings.some(finding => finding.kind === "write_gates_unverified"), false);
    assert.equal(call(["agent", "get", "fixture"]).data.agent.registered, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
