/**
 * @file 验证 City Global/Workspace Env 文件存储与优先级。
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RootLease, resolve_resource_root } from "@downcity/city/local";
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { create_agent_config } from "../bin/city/process/registry/AgentConfigRepository.js";
import { create_workspace } from "../bin/city/process/registry/WorkspaceRepository.js";
/** 通过构建后的 Go 入口检查实际写入与宿主广播。 */
function env_command(root, ...args) {
  const cli = fileURLToPath(new URL('../bin/native.js', import.meta.url));
  const output = execFileSync(process.execPath, [cli, 'env', ...args, '--json'], {
    env: { ...process.env, DC_PLATFORM_ROOT: root, DOWNCITY_URL: '', DOWNCITY_TOKEN: '' },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000,
  });
  return JSON.parse(output).data;
}

test("Env 文件修改保留注释并消除目标 key 的重复声明", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-env-file-"));
  const file_path = path.join(root, ".env");
  try {
    await fs.writeFile(file_path, "# user comment\nKEEP=value\nTARGET=old\nTARGET=duplicate\n", "utf8");
    env_command(root, 'set', 'target', 'new value', '--global');
    const content = await fs.readFile(file_path, "utf8");
    assert.match(content, /# user comment/u);
    assert.match(content, /KEEP=value/u);
    assert.equal((content.match(/^TARGET=/gmu) || []).length, 1);
    assert.equal((parse(await fs.readFile(file_path))).TARGET, "new value");
    assert.equal(env_command(root, 'delete', 'TARGET', '--global').changed, true);
    assert.equal((parse(await fs.readFile(file_path))).TARGET, undefined);
    assert.equal((parse(await fs.readFile(file_path))).KEEP, "value");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Agent Env 写入 Workspace，City 未运行时不产生广播目标", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "downcity-agent-env-target-"));
  const previous_directory = process.cwd();
  const workspace_path = path.join(await fs.realpath(root), "workspace");
  await fs.mkdir(workspace_path);
  const previous_platform_root = process.env.DC_PLATFORM_ROOT;
  process.env.DC_PLATFORM_ROOT = path.join(root, "platform");
  try {
    // 离线查询要求 City 根已初始化；当前目录决定此次操作的 Workspace。
    const lease = RootLease.acquire_write(resolve_resource_root());
    try {
      create_workspace({ workspace_path });
      create_agent_config({ agent_id: "env_target_agent", version: "1.0.0" });
    } finally {
      lease.release();
    }
    process.chdir(workspace_path);
    const result = env_command(process.env.DC_PLATFORM_ROOT, 'set', 'agent_key', 'agent value', '--agent', 'env_target_agent');
    assert.equal((parse(await fs.readFile(path.join(workspace_path, ".env")))).AGENT_KEY, "agent value");
    assert.deepEqual(result.broadcast.updated_agent_ids, []);
    assert.deepEqual(result.broadcast.failed_agents, []);
  } finally {
    process.chdir(previous_directory);
    if (previous_platform_root === undefined) delete process.env.DC_PLATFORM_ROOT;
    else process.env.DC_PLATFORM_ROOT = previous_platform_root;
    await fs.rm(root, { recursive: true, force: true });
  }
});
