/** 离线数据归属计划：只搬迁明确的业务目录，不推断源码入口、身份或模型绑定。 */
import fs from "node:fs";
import path from "node:path";
import { assert_plain_path, stat_optional, inventory } from "./data-layout-files.mjs";

const power_entries = {
  task: ["tasks", "logs"],
  messenger: ["accounts", "interaction-management", "logs", "messenger", "messenger.db", "messenger.db-wal", "messenger.db-shm", "outbound-files"],
  memory: [".locks", "agent", "city", "delivery", "dreaming", "logs", "processing", "user", "workspaces"],
  mcp: ["logs"],
  web: ["browser", "profiles", "logs"],
  email: ["logs"],
  skill: ["logs"],
};
// 共享配置和认证保留在内置 Power 目录，不参与业务数据搬迁。
const local_resources = new Map([["mcp", ["servers", "auth", "power.toml"]]]);
const definition_entries = new Set(["data", "src", "dist", ".runtime", "config.toml", "power.json", "package.json", "README.md", "package-lock.json", "pnpm-lock.yaml"]);
const id_pattern = /^[a-z0-9]+(?:_[a-z0-9]+)*$/u;
const power_id_pattern = /^[a-z0-9][a-z0-9_-]*$/u;

/** 不发送信号；无法确认进程退出时拒绝迁移。 */
function assert_process_stopped(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("layout_writer_descriptor_invalid");
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === "ESRCH") return; throw error; }
  throw new Error("layout_writers_running");
}

/** Chromium 的 SingletonLock 是 hostname-pid 链接；锁目标不作为文件路径打开。 */
function assert_browser_profiles_offline(root) {
  const directories = ["powers/web/browser", "powers/web/data/shared/browser"];
  for (const [base, suffix] of [["agents", "powers/web/browser"], ["powers/web/data/agents", "browser"]]) {
    const directory = path.join(root, base);
    assert_plain_path(directory);
    if (stat_optional(directory)) for (const id of fs.readdirSync(directory)) {
      const owner = path.join(directory, id);
      assert_plain_path(owner);
      if (stat_optional(owner)?.isDirectory()) directories.push(`${base}/${id}/${suffix}`);
    }
  }
  for (const relative of directories) {
    const directory = path.join(root, relative);
    assert_plain_path(directory);
    if (!stat_optional(directory)) continue;
    for (const name of fs.readdirSync(directory)) {
      const profile = path.join(directory, name);
      assert_plain_path(profile);
      if (!stat_optional(profile)?.isDirectory()) continue;
      const lock = path.join(profile, "SingletonLock");
      const stat = stat_optional(lock);
      if (!stat) continue;
      if (!stat.isSymbolicLink()) throw new Error("layout_browser_lock_invalid");
      const match = /-(\d+)$/u.exec(fs.readlinkSync(lock));
      if (!match) throw new Error("layout_browser_lock_invalid");
      assert_process_stopped(Number(match[1]));
    }
  }
}

/** 回执中的路径只能是已知归属映射，不能成为任意文件移动指令。 */
export function valid_layout_move({ source, destination }) {
  if (typeof source !== "string" || typeof destination !== "string") return false;
  for (const [power_id, entries] of Object.entries(power_entries)) {
    if (entries.some(name => source === `powers/${power_id}/${name}` && destination === `powers/${power_id}/data/shared/${name}`)) return true;
  }
  // 旧版已签发的回执仍可校验和回滚，但新计划不再移动认证与服务目录。
  const old_roots = {
    "powers/mcp/servers": "powers/mcp/data/shared/servers",
    "powers/mcp/auth": "powers/mcp/data/shared/auth",
    "user/memory": "powers/memory/data/shared/user",
    "memory/dreaming": "powers/memory/data/shared/dreaming",
    "city/interaction-management": "powers/messenger/data/shared/interaction-management",
  };
  if (old_roots[source] === destination) return true;
  const agent_power = /^agents\/([^/]+)\/powers\/([^/]+)$/u.exec(source);
  if (agent_power && id_pattern.test(agent_power[1]) && power_id_pattern.test(agent_power[2])) {
    return destination === `powers/${agent_power[2]}/data/agents/${agent_power[1]}`;
  }
  const agent_memory = /^agents\/([^/]+)\/memory$/u.exec(source);
  return Boolean(agent_memory && id_pattern.test(agent_memory[1]) && destination === `powers/memory/data/agents/${agent_memory[1]}`);
}

/** 检查宿主与旧 daemon；迁移不代替用户停止进程，也不清除存活登记。 */
export function assert_offline_writers(root) {
  for (const entry of ["runtimes/city/host.json", "runtimes/city/daemon.json", "runtimes/city/daemon.pid"]) {
    const filename = path.join(root, entry);
    assert_plain_path(filename);
    if (!stat_optional(filename)) continue;
    const text = fs.readFileSync(filename, "utf8");
    let pid;
    try { pid = entry.endsWith(".pid") ? Number(text.trim()) : JSON.parse(text).pid; }
    catch { throw new Error("layout_writer_descriptor_invalid"); }
    assert_process_stopped(pid);
  }
  assert_browser_profiles_offline(root);
}

/** 枚举已知旧路径；先发现全部冲突，再允许备份和修改业务状态。 */
export function plan_data_moves(root) {
  if (stat_optional(path.join(root, "extensions"))) throw new Error("layout_source_conversion_required");
  const candidates = [];
  const containers = [];
  const add = (source, destination) => {
    const source_path = path.join(root, source);
    assert_plain_path(source_path);
    assert_plain_path(path.join(root, destination));
    const stat = stat_optional(source_path);
    if (!stat) return;
    if (!source.startsWith("powers/") && !stat.isDirectory()) throw new Error("layout_source_directory_required");
    // 内部链接只记录原始目标，不跟随；数据归属目录及其祖先仍须为真实目录。
    candidates.push({ source, destination, inventory: inventory(source_path, { allow_links: true }) });
  };
  for (const [power_id, entries] of Object.entries(power_entries)) {
    const directory = path.join(root, "powers", power_id);
    assert_plain_path(directory);
    if (!stat_optional(directory)) continue;
    if (fs.readdirSync(directory).some(name => !definition_entries.has(name) && !local_resources.get(power_id)?.includes(name) && !entries.includes(name))) throw new Error("layout_unknown_power_entry");
    for (const name of entries) add(`powers/${power_id}/${name}`, `powers/${power_id}/data/shared/${name}`);
  }
  for (const [source, destination] of [["user/memory", "powers/memory/data/shared/user"], ["memory/dreaming", "powers/memory/data/shared/dreaming"], ["city/interaction-management", "powers/messenger/data/shared/interaction-management"]]) add(source, destination);
  const agents = path.join(root, "agents");
  assert_plain_path(agents);
  if (stat_optional(agents)) for (const agent_id of fs.readdirSync(agents).sort()) {
    const directory = path.join(agents, agent_id);
    assert_plain_path(directory);
    if (!stat_optional(directory)?.isDirectory()) continue;
    const powers = path.join(directory, "powers");
    const memory = path.join(directory, "memory");
    if (!stat_optional(powers) && !stat_optional(memory)) continue;
    if (!id_pattern.test(agent_id)) throw new Error("layout_agent_identity_invalid");
    assert_plain_path(powers);
    if (stat_optional(powers)) {
      if (!fs.lstatSync(powers).isDirectory()) throw new Error("layout_source_directory_required");
      containers.push(`agents/${agent_id}/powers`);
      for (const power_id of fs.readdirSync(powers).sort()) {
        if (!power_id_pattern.test(power_id)) throw new Error("layout_power_identity_invalid");
        add(`agents/${agent_id}/powers/${power_id}`, `powers/${power_id}/data/agents/${agent_id}`);
      }
    }
    add(`agents/${agent_id}/memory`, `powers/memory/data/agents/${agent_id}`);
  }
  // 空占位目录没有业务字节；单独记录，回滚时恢复，不能遮蔽另一份非空数据。
  const empty_sources = candidates.filter(move => move.inventory.length === 1 && move.inventory[0].kind === "directory");
  const moves = candidates.filter(move => !empty_sources.includes(move));
  const destinations = new Set();
  for (const move of moves) {
    if (destinations.has(move.destination) || stat_optional(path.join(root, move.destination))) throw new Error("layout_destination_conflict");
    destinations.add(move.destination);
  }
  return { moves, empty_sources, containers };
}

/** 回滚只允许恢复旧 Agent Power 容器，不允许回执任意创建目录。 */
export function valid_layout_container(entry) {
  const match = typeof entry === "string" && /^agents\/([^/]+)\/powers$/u.exec(entry);
  return Boolean(match && id_pattern.test(match[1]));
}
