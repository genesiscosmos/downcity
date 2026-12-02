/** Shell 所有者删除边界回归：临时 scope 与可控 Sandbox 检查，不读取真实进程或运行数据。 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Shell } from "../bin/shell/index.js";
import { read_shell_agent_references, read_local_shell_agent_references } from "../bin/shell/session/ShellAgentReferences.js";
import { create_test_sandbox_provider } from "./PlatformSandbox.mjs";

async function fixture(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shell-agent-resource-"));
  try { await run(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test("snapshot reader protects pending delivery and never treats an unsupervised process as idle", async () => fixture(async root => {
  const data_path = path.join(root, "workspaces", "project");
  const file = path.join(data_path, "shell", "process", "snapshot.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  const snapshot = { shell_id: "process", status: "running", completion_target: { agent_id: "target", session_id: "source" }, auto_notify_on_exit: true, notification_sent: false, cmd: "DO NOT RETURN", last_output_preview: "PRIVATE" };
  await fs.writeFile(file, JSON.stringify(snapshot));
  const before = await fs.readFile(file, "utf8");
  const unknown = await read_local_shell_agent_references(root, "target");
  assert.equal(unknown.some(item => item.kind === "shell_unknown_process"), true);
  assert.equal(JSON.stringify(unknown).includes("PRIVATE"), false);
  assert.equal(JSON.stringify(unknown).includes("DO NOT RETURN"), false);
  assert.deepEqual(await read_shell_agent_references(data_path, "other"), []);
  assert.equal((await read_shell_agent_references(data_path, "target", false, new Set(["process"])))[0].kind, "shell_process");
  assert.equal(await fs.readFile(file, "utf8"), before);
  snapshot.status = "completed";
  await fs.writeFile(file, JSON.stringify(snapshot));
  assert.deepEqual((await read_shell_agent_references(data_path, "target")).map(item => item.kind), ["shell_delivery"]);
  snapshot.notification_state = "delivered";
  await fs.writeFile(file, JSON.stringify(snapshot));
  assert.deepEqual(await read_shell_agent_references(data_path, "target"), []);
}));

test("guard rejects new commands while existing Sandbox startup remains live and is never stopped", async () => fixture(async root => {
  const provider = create_test_sandbox_provider();
  let checked;
  let proceed;
  const entered = new Promise(resolve => { checked = resolve; });
  provider.check = async () => { checked(); await new Promise(resolve => { proceed = resolve; }); return { ok: true, backend: provider.backend, issues: [] }; };
  const shell = new Shell({ sandbox_provider: provider });
  shell.bind({ workspace_id: "agent-main:target", root_path: root, data_path: path.join(root, "runtime") });
  try {
    const release = shell.guard_agent_resources("target");
    const input = { execution_id: "fixture", cmd: "printf done", cwd: root, shell_path: "/bin/sh", login: false, env: {} };
    await assert.rejects(shell.run_sandbox_command(input), /resource_busy/);
    release(); release();
    const pending = shell.run_sandbox_command(input);
    await entered;
    assert.throws(() => shell.guard_agent_resources("target"), /resource_busy/);
    assert.equal(provider.workspaces.get("agent-main:target").stopped, false);
    assert.equal((await shell.inspect_agent_resources("target")).some(item => item.kind === "shell_admission"), true);
    proceed();
    await pending;
    const final_release = shell.guard_agent_resources("target");
    final_release();
  } finally { proceed?.(); await shell.dispose(); }
}));
