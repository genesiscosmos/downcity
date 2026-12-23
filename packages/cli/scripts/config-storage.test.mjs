/** CLI 文件型 Agent/Power 配置与本地控制面行为测试。 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { parse as parse_toml } from "smol-toml";
import { PowerSourceManager, PowerSourceRepository, PowerSourceService, resolve_power_source_host_modules } from "@downcity/city/local";
import { create_builtin_power_registrations } from "@downcity/powers";
import { spawnSync } from "node:child_process";

function create_temp_root() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "downcity-config-storage-"));
}

test("City reset 只删除 SQLite 数据库文件", async () => {
  const platform_root = create_temp_root();
  const database_path = path.join(platform_root, "downcity.db");
  const preserved_files = [
    path.join(platform_root, ".env"),
    path.join(platform_root, "agents", "keep", "agent.json"),
    path.join(platform_root, "powers", "keep.txt"),
  ];
  try {
    fs.mkdirSync(path.join(platform_root, "agents", "keep"), { recursive: true });
    fs.mkdirSync(path.join(platform_root, "powers"), { recursive: true });
    for (const file_path of [database_path, `${database_path}-wal`, `${database_path}-shm`, ...preserved_files]) {
      fs.writeFileSync(file_path, "keep");
    }
    const { reset_city_database } = await import("../bin/city/runtime/CityReset.js");
    const removed_files = await reset_city_database(platform_root);
    assert.deepEqual(removed_files.sort(), [
      database_path,
      `${database_path}-shm`,
      `${database_path}-wal`,
    ].sort());
    for (const file_path of preserved_files) assert.equal(fs.existsSync(file_path), true);
  } finally {
    fs.rmSync(platform_root, { recursive: true, force: true });
  }
});

test("Agent 文件定义与 Workspace 数据库索引独立管理", async () => {
  const platform_root = create_temp_root();
  const project_root = create_temp_root();
  process.env.DC_PLATFORM_ROOT = platform_root;
  try {
    const agents = await import("../bin/city/process/registry/AgentConfigRepository.js");
    const workspaces = await import("../bin/city/process/registry/WorkspaceRepository.js");
    const workspace = workspaces.create_workspace({ workspace_path: project_root, name: "Project" });
    agents.create_agent_config({
      agent_id: "file_agent",
      execution: { type: "api", model_id: "model_a" },
      instruction: "You are File Agent.",
    });
    assert.equal(workspaces.get_workspace(workspace.workspace_id).workspace_path, project_root);

    const agent_dir = path.join(platform_root, "agents", "file_agent");
    const agent_file = parse_toml(fs.readFileSync(path.join(agent_dir, "agent.toml"), "utf8"));
    assert.equal(agent_file.schema_version, 2);
    assert.equal("powers" in agent_file, false);
    assert.equal(agent_file.instructions, "You are File Agent.");
    assert.equal(agents.get_agent_config("file_agent").instruction, agent_file.instructions);

    const database = new Database(path.join(platform_root, "downcity.db"), { readonly: true });
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table';")
      .all().map((row) => row.name);
    database.close();
    assert.equal(tables.includes("managed_agents"), false);
    assert.equal(tables.includes("agent_powers"), false);
    assert.equal(tables.includes("power_resources"), false);
    assert.equal(tables.includes("power_installations"), false);
  } finally {
    delete process.env.DC_PLATFORM_ROOT;
    fs.rmSync(platform_root, { recursive: true, force: true });
    fs.rmSync(project_root, { recursive: true, force: true });
  }
});

test("Downtown 只接受新的 Downtown 身份环境变量", async () => {
  const platform_root = create_temp_root();
  process.env.DC_PLATFORM_ROOT = platform_root;
  try {
    const { DowntownSessionResolver } = await import("../bin/city/shared/DowntownSessionResolver.js");
    const resolver = new DowntownSessionResolver();
    const current = await resolver.resolve_current_user({
      env: {
        DOWNCITY_DOWNTOWN_URL: "https://downtown.example.com/",
        DOWNCITY_USER_TOKEN: "current-user-token",
      },
      verify_user: false,
    });
    assert.equal(current.downtown_url, "https://downtown.example.com");
    assert.equal(current.user_token, "current-user-token");
    const legacy = await resolver.resolve_current_user({
      env: { CITY_URL: "https://legacy.example.com", CITY_USER_TOKEN: "legacy-token" },
      require_user_token: false,
      verify_user: false,
    });
    assert.equal(legacy.downtown_url, "https://api.downcity.ai");
    assert.equal(legacy.user_token, "");
  } finally {
    delete process.env.DC_PLATFORM_ROOT;
    fs.rmSync(platform_root, { recursive: true, force: true });
  }
});

test("平台身份凭证不会向 Workspace 泄漏", async () => {
  const { strip_platform_session_env } = await import("../bin/city/env/ProcessEnv.js");
  assert.deepEqual(strip_platform_session_env({
    SAFE_VALUE: "kept",
    DOWNCITY_DOWNTOWN_URL: "https://downtown.example.com",
    DOWNCITY_USER_TOKEN: "token",
    CITY_URL: "https://legacy.example.com",
  }), { SAFE_VALUE: "kept" });
});

test("CLI City daemon 使用唯一的全局 runtime", async () => {
  const platform_root = create_temp_root();
  process.env.DC_PLATFORM_ROOT = platform_root;
  try {
    const paths = await import("../bin/city/process/registry/CityPaths.js");
    const daemon = await import("../bin/city/process/daemon/Manager.js");
    const runtime_dir = paths.get_city_daemon_runtime_dir_path();
    assert.equal(runtime_dir, path.join(platform_root, "runtimes", "city"));
    assert.equal(daemon.get_daemon_pid_path(), path.join(runtime_dir, "daemon.pid"));
    assert.equal(daemon.get_daemon_meta_path(), path.join(runtime_dir, "daemon.json"));
  } finally {
    delete process.env.DC_PLATFORM_ROOT;
    fs.rmSync(platform_root, { recursive: true, force: true });
  }
});

test("City HTTP Bearer Token 按允许的 Agent 范围隔离", async () => {
  const platform_root = create_temp_root();
  process.env.DC_PLATFORM_ROOT = platform_root;
  try {
    const { create_local_data } = await import("@downcity/city/local");
    const { AuthService } = await import("../bin/city/runtime/auth/AuthService.js");
    const data = create_local_data();
    const first = new AuthService({ agent_id: "agent_one", repository: data.city_tokens });
    const token = data.city_tokens.create({ name: "test", all_agents: false, agent_ids: ["agent_one"], expires_at: null });
    assert.equal(first.authenticate_bearer_header(`Bearer ${token.token}`).agent_id, "agent_one");
    const second = new AuthService({ agent_id: "agent_two", repository: data.city_tokens });
    assert.throws(() => second.authenticate_bearer_header(`Bearer ${token.token}`), /Invalid City Token/u);
    data.database.close();
  } finally {
    delete process.env.DC_PLATFORM_ROOT;
    fs.rmSync(platform_root, { recursive: true, force: true });
  }
});

/** 离线 CLI 经 City 的同一管理入口准备 Power，测试目录随用例一起回收。 */
function power_fixture(t, fields = {}) {
  const root_path = create_temp_root();
  t.after(() => fs.rmSync(root_path, { recursive: true, force: true }));
  const source = path.join(root_path, "source");
  fs.mkdirSync(path.join(source, "src"), { recursive: true });
  fs.writeFileSync(path.join(source, "power.json"), JSON.stringify({ id: "example", ...fields }));
  fs.writeFileSync(path.join(source, "src/power.ts"), "export default function main() {}\n");
  const repository = new PowerSourceRepository(root_path, true);
  const service = new PowerSourceService(new PowerSourceManager(repository, {
    root_path,
    host_modules: resolve_power_source_host_modules(),
    assert_power_id(power_id) {
      if (power_id === "messenger") throw new Error("Power ID conflict");
    },
  }));
  const add = () => service.dispatch("power.add", { source });
  return { root_path, source, service, add, directory: path.join(root_path, "powers", "example") };
}

test("第三方 Power 使用清单 ID，源码和准备好的快照按身份归档", async (t) => {
  const { add, directory } = power_fixture(t);
  const result = await add();
  assert.equal(result.power_id, "example");
  assert.equal(result.status, "pending");
  const snapshot = result.pending_snapshot;
  assert.ok(fs.existsSync(path.join(directory, "src/power.ts")));
  assert.ok(fs.existsSync(path.join(directory, "dist", snapshot.snapshot_id, snapshot.entry)));
});

test("同一来源重装复用 City 唯一记录并保留配置", async (t) => {
  const { add, service, directory } = power_fixture(t);
  const first = await add();
  const input = { power_id: first.power_id };
  await service.dispatch("power.configure", { ...input, configuration: { language: "en" } });
  const again = await add();
  assert.equal(again.pending_snapshot.snapshot_id, first.pending_snapshot.snapshot_id);
  assert.equal((await service.dispatch("power.list", {})).length, 1);
  assert.equal((await service.dispatch("power.configuration", input)).config.language, "en");
  assert.match(fs.readFileSync(path.join(directory, "config.toml"), "utf8"), /language\s*=\s*"en"/u);
});

test("Power 快照复制本地图标并保留远程图标地址", async (t) => {
  for (const icon of ["logo.svg", "https://example.org/logo.svg"]) {
    const { add, directory, source } = power_fixture(t, { icon });
    fs.writeFileSync(path.join(source, "logo.svg"), "<svg/>");
    const { pending_snapshot } = await add();
    const dist = path.join(directory, "dist", pending_snapshot.snapshot_id);
    const metadata = JSON.parse(fs.readFileSync(path.join(dist, "renderers.json"), "utf8"));
    if (icon.startsWith("https:")) assert.equal(metadata.icon, icon);
    else assert.equal(fs.readFileSync(path.join(dist, "assets", metadata.icon), "utf8"), "<svg/>");
  }
});

test("第三方 Power 保留声明的 Markdown 文档，拒绝无效声明", async (t) => {
  const { source, directory, add } = power_fixture(t, { readme: "Guide.md" });
  fs.writeFileSync(path.join(source, "Guide.md"), "# Example");
  await add();
  assert.equal(fs.readFileSync(path.join(directory, "Guide.md"), "utf8"), "# Example");
  await assert.rejects(power_fixture(t, { readme: 123 }).add(), /readme/u);
});

test("Power 安装拒绝预留 ID、非法清单与目录外入口", async (t) => {
  await assert.rejects(power_fixture(t, { id: "messenger" }).add(), /Power ID conflict/u);
  await assert.rejects(power_fixture(t, { id: 123 }).add(), /power.json/u);
  const { add, root_path } = power_fixture(t, { main: "../other.ts" });
  fs.writeFileSync(path.join(root_path, "other.ts"), "export default {};");
  await assert.rejects(add(), /Power entry must stay inside its directory/u);
});

test("离线安装和保存配置均不运行入口", async (t) => {
  const { source, root_path, add, service } = power_fixture(t);
  const marker = path.join(root_path, "executed");
  fs.writeFileSync(path.join(source, "src/power.ts"),
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'executed'); export default function main() {}`);
  const result = await add();
  assert.equal(result.status, "pending");
  const updated = await service.dispatch("power.configure", { power_id: result.power_id, configuration: { enabled: true } });
  assert.equal(updated.error, null);
  assert.equal(fs.existsSync(marker), false);
});

test("已安装的 Power 不能通过修改清单切换身份", async (t) => {
  const { add, directory, service } = power_fixture(t);
  const original = await add();
  fs.writeFileSync(path.join(directory, "power.json"), JSON.stringify({ id: "other" }));
  const result = await service.dispatch("power.reload", { power_id: original.power_id });
  assert.equal(result.error.code, "power_id_conflict");
  assert.equal(result.pending_snapshot.snapshot_id, original.pending_snapshot.snapshot_id);
});

test("内建 Power 注册表与 CLI 目录共享身份及页面能力", async (t) => {
  const platform_root_path = create_temp_root();
  t.after(() => fs.rmSync(platform_root_path, { recursive: true, force: true }));
  const registrations = await create_builtin_power_registrations({ platform_root_path });
  const result = spawnSync(process.execPath, [path.resolve("bin/downcity.js"), "power", "list", "--json"], {
    encoding: "utf8", timeout: 20000, env: { ...process.env, DC_PLATFORM_ROOT: platform_root_path },
  });
  assert.equal(result.status, 0, result.stderr);
  const { powers } = JSON.parse(result.stdout);
  for (const name of ["messenger", "memory", "web", "skills", "mcp"]) {
    const registration = registrations.find(({ power }) => power.name === name);
    assert.equal(registration.has_mainview, true);
    assert.equal(registration.has_config, name === "mcp");
    assert.ok(powers.some((item) => item.power_id === name && item.kind === "builtin"));
  }
});

test("CLI 生命周期只属于 City 且 Agent model 命令可见", () => {
  const platform_root = create_temp_root();
  try {
    const result = spawnSync(process.execPath, [path.resolve("bin/downcity.js"), "agent", "--help"], {
      encoding: "utf8",
      env: { ...process.env, DC_PLATFORM_ROOT: platform_root, NO_COLOR: "1" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /model/u);
    assert.doesNotMatch(result.stdout, /\bstart\b/u);
    assert.doesNotMatch(result.stdout, /\bstop\b/u);
  } finally {
    fs.rmSync(platform_root, { recursive: true, force: true });
  }
});

test("Agent 模型选择只接受对话执行模型", async () => {
  const binding = await import("../bin/city/runtime/city-model/CityAiServiceBinding.js");
  const descriptor = (id, modalities) => ({ id, name: id, description: id, modalities, tags: [] });
  const choices = binding.toCityAiModelChoices([
    descriptor("chat", ["text", "stream"]),
    descriptor("compatible", ["openai"]),
    descriptor("image", ["image"]),
    descriptor("speech", ["tts", "asr"]),
  ]);
  assert.deepEqual(choices.map((choice) => choice.value), ["chat", "compatible"]);
});
