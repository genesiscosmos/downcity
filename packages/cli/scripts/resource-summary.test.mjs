/** City 查询的真实 CLI 入口回归；只在临时数据根写入测试资源，不启动宿主。 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath as file_url_to_path } from "node:url";
import { LocalHostClient, ManagementChannel, RootLease, ensure_local_city, local_status, shutdown_local_city } from "@downcity/city/local";
import { read_host_status } from "../bin/city/resources/HostCommands.js";

const cli = file_url_to_path(new URL("../bin/downcity.js", import.meta.url));

/** 同一个测试内共享隔离数据目录，分别核对退出码、stdout 和 stderr。 */
function fixture(ctx) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "city-summary-"));
  const root = path.join(home, "data");
  ctx.after(() => fs.rmSync(home, { recursive: true, force: true }));
  function run(args, code = 0) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      encoding: "utf8", timeout: 20000,
      env: { ...process.env, HOME: home, DC_PLATFORM_ROOT: root, DC_CLI_LANG: "en", FORCE_COLOR: "0" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, code, result.stderr + result.stdout);
    if (code === 0 || args.includes("--json")) assert.equal(result.stderr, "");
    return result;
  }
  function json(args, code = 0) {
    const { stdout } = run([...args, "--json"], code);
    assert.equal(stdout.trim().split("\n").length, 1);
    const result = JSON.parse(stdout);
    assert.equal(result.schema_version, 1);
    assert.equal(result.success, code === 0);
    return result;
  }
  return { home, root, run, json };
}

test("status 区分离线、无法确认和用法错误；查询不初始化目录", (ctx) => {
  const { home, root, run, json } = fixture(ctx);
  const status = json(["--quiet", "status"]);
  assert.equal(status.command, "status");
  assert.deepEqual(status.data, { state: "offline" });
  assert.equal(status.meta.root_path, root);
  assert.equal(status.meta.host, null);
  assert.match(run(["--lang", "zh", "status"]).stdout, /离线[\s\S]+city on/);
  assert.equal(run(["status", "--quiet"]).stdout, "");
  assert.equal(fs.existsSync(root), false);
  const invalid = json(["--lang", "en", "status", `--root=${home}`, "--bad"], 2);
  assert.equal(invalid.command, "status");
  assert.equal(invalid.meta.root_path, home);
  assert.equal(invalid.error.code, "usage_error");
  const unverified = json(["status", "--root", home], 5);
  assert.equal(unverified.data, null);
  assert.equal(unverified.error.code, "coordination_required");
  assert.equal(fs.existsSync(path.join(home, "runtimes")), false);
});

test('启动持有写租约但尚未登记时，状态查询提示稍后重试', ctx => {
  const { root, run, json } = fixture(ctx);
  const lease = RootLease.acquire_write(root);
  try {
    assert.deepEqual(json(['status']).data, { state: 'starting' });
    assert.match(run(['status']).stdout, /starting or data directory busy/);
  } finally { lease.release(); }
});

test('停机中的宿主只显示阶段，旧版宿主丢失管理入口时不泄露路径或自动重启', async ctx => {
  const { root, run, json } = fixture(ctx);
  const lease = RootLease.acquire_write(root);
  const channel = await ManagementChannel.publish(root, { owner: 'city', instance_id: crypto.randomUUID() }, {
    dispatch: async () => assert.fail('不应提交业务请求'),
  });
  try {
    await channel.close();
    assert.deepEqual(json(['status']).data, { state: 'stopping' });
    assert.match(run(['restart'], 5).stderr, /stopping/);
    const file = path.join(root, 'runtimes', 'city', 'host.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...state, state: 'ready' }));
    assert.equal(json(['status'], 5).error.code, 'host_unreachable');
    for (const command of ['status', 'restart']) {
      const message = run([command], 5).stderr;
      assert.match(message, /management channel unavailable/);
      assert.doesNotMatch(message, /lstat|\.sock/);
    }
  } finally { await channel.unpublish(); lease.release(); }
});

test('独立宿主重启后重新握手，保留宿主类型并切换实例', async ctx => {
  const { root, run, json } = fixture(ctx);
  try {
    await ensure_local_city(root);
    const before = json(['status']).data;
    run(['restart']);
    const after = json(['status']).data;
    assert.equal(after.state, 'ready');
    assert.equal(after.owner, 'city');
    assert.notEqual(after.instance_id, before.instance_id);
    assert.notEqual(after.pid, before.pid);
  } finally {
    const status = await local_status(root);
    if (status.state === 'ready') await shutdown_local_city(root, status.instance_id);
  }
});

test("Agent 和工作区列表保留完整 ID；空目录与筛选无结果的提示不同", (ctx) => {
  const { home, root, run, json } = fixture(ctx);
  assert.match(run(["agent", "list"]).stdout, /city agent create --help/);
  assert.match(run(["workspace", "list"]).stdout, /city workspace register --help/);
  assert.equal(fs.existsSync(root), false);
  json(["agent", "create", "--id", "reader", "--name", "审阅", "--role", "editor"]);
  const summary = run(["agent", "list"]).stdout;
  assert.match(summary, /审阅 · reader\s+Runtime unknown · No model set/);
  assert.doesNotMatch(summary, /revision|sha256|created_at|runtime_state|\x1b/);
  const agents = json(["agent", "list", "--quiet"]);
  assert.equal(agents.command, "agent.list");
  assert.equal(agents.data.items[0].runtime_state, "unknown");
  assert.ok(run(["--verbose", "agent", "list"]).stdout.includes(agents.data.items[0].revision));
  const empty = run(["agent", "list", "--query", "no-match"]).stdout;
  assert.match(empty, /No matching agents/);
  assert.doesNotMatch(empty, /create/);
  const project = path.join(home, "example project");
  fs.mkdirSync(project);
  const saved = json(["workspace", "register", project]);
  const workspaces = json(["workspace", "list"]);
  assert.equal(workspaces.command, "workspace.list");
  assert.equal(workspaces.data.items[0].workspace_id, saved.data.workspace.workspace_id);
  fs.rmdirSync(project);
  const output = run(["--lang", "zh", "workspace", "list"]).stdout;
  assert.ok(output.includes(saved.data.workspace.workspace_id));
  assert.ok(output.includes(project));
  assert.match(output, /路径不存在/);
  assert.equal(run(["--quiet", "workspace", "list"]).stdout, "");
});

test("已确认的宿主仅返回公开摘要；详细模式显示能力且释放客户端", async (ctx) => {
  let closed = false;
  ctx.mock.method(LocalHostClient, "inspect", async () => ({
    state: { pid: 123, owner: "desktop", instance_id: "example", started_at: "2026-01-01T00:00:00Z", rpc_host: "::1", rpc_port: 15314, management_endpoint: "internal-only" },
    runtime: { version: "fixture", protocol: 2, session: 1, interaction: 2, compatible: true, build_differs: false },
    capabilities: ["agent.list"], close: async () => { closed = true; },
  }));
  const result = await read_host_status("/example", new AbortController().signal);
  assert.equal(closed, true);
  assert.doesNotMatch(JSON.stringify(result), /internal-only/);
  assert.equal(result.meta.source, "host");
  assert.deepEqual(result.data.rpc, { host: '::1', port: 15314 });
  assert.deepEqual(result.data.capabilities, ['agent.list']);
});

test("根帮助与实际命令树一致；帮助和轻量查询不加载宿主或内建 Block", (ctx) => {
  const { home, root, run } = fixture(ctx);
  const guard = path.join(home, "lightweight.mjs");
  fs.writeFileSync(guard, `
    import { registerHooks } from "node:module";
    registerHooks({
      resolve(id, context, next) {
        if (id === "@downcity/blocks" || id === "@downcity/sandbox-native" || id === "@downcity/city/local/host" || id.endsWith("/LocalHost.js")) {
          throw new Error("Unexpected runtime dependency: " + id);
        }
        if (process.argv.at(-1) === "--help" && id.startsWith("@downcity/")) {
          throw new Error("Root help loaded an SDK: " + id);
        }
        return next(id, context);
      },
    });
  `);
  for (const args of [["--lang", "zh", "--help"], ["--help"], ["status"], ["agent", "list"], ["workspace", "list"]]) {
    const result = spawnSync(process.execPath, ["--import", guard, cli, ...args], {
      encoding: "utf8", timeout: 20000,
      env: { ...process.env, HOME: home, DC_PLATFORM_ROOT: root, DC_CLI_LANG: "en", FORCE_COLOR: "0" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    if (args.at(-1) === "--help") assert.equal(result.stdout, run(["--quiet", ...args]).stdout);
  }
  assert.equal(fs.existsSync(root), false);
});
