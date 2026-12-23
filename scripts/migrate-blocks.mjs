/**
 * 对已停写的本地 City 生成独立 Blocks 副本。原根保留为回退点，拒绝目录合并。
 * 未完成的输出始终带启动门禁；更正源数据后须指定新的空目标重试。
 */
import fs from "node:fs";
import path from "node:path";
import { load_layout_runtime } from "./lib/data-layout-runtime.mjs";
import { check_catalog, convert_database, convert_hooks, convert_notifications } from "./lib/block-storage-conversion.mjs";

/** 只检查框架将访问的路径。业务目录内部的符号链接按原文复制，不解引用。 */
function entry(filename, directory = false) {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error(`unexpected_entry: ${filename}`);
  return true;
}

function children(directory) {
  if (!entry(directory, true)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    if (item.isSymbolicLink()) throw new Error(`linked_directory: ${item.name}`);
    return item.isDirectory() ? [path.join(directory, item.name)] : [];
  });
}

function database(filename, agent_id) {
  for (const suffix of ["-wal", "-shm", "-journal"]) entry(filename + suffix);
  if (entry(filename)) convert_database(filename, agent_id);
}

function convert_copy(root) {
  const old = path.join(root, "powers");
  for (const directory of children(old)) {
    if (entry(path.join(directory, "power.json")) || entry(path.join(directory, ".runtime"), true)
      || entry(path.join(directory, "block.json")) || entry(path.join(directory, "block.toml"))) {
      throw new Error(`source_or_conflict_requires_review: ${path.basename(directory)}`);
    }
    const config = path.join(directory, "power.toml");
    if (entry(config)) fs.renameSync(config, path.join(directory, "block.toml"));
  }
  const notification = path.join(old, "notification");
  const data = path.join(notification, "data");
  const shared = path.join(data, "shared");
  if (entry(notification, true)) {
    if (entry(path.join(notification, "notifications.json"))) throw new Error("notification_layout_migration_required");
    const file = path.join(shared, "notifications.json");
    if (entry(data, true) && entry(shared, true) && entry(file)) {
      fs.writeFileSync(file, JSON.stringify(convert_notifications(JSON.parse(fs.readFileSync(file, "utf8")))));
    }
  }
  const city = path.join(root, "city");
  if (entry(city, true) && entry(path.join(city, "generated"), true)) {
    const catalog = path.join(city, "generated", "catalog.json");
    if (entry(catalog)) check_catalog(JSON.parse(fs.readFileSync(catalog, "utf8")));
  }
  database(path.join(root, "city.db"));
  for (const agent of children(path.join(root, "agents"))) {
    if (entry(path.join(agent, "powers"), true)) throw new Error("agent_layout_migration_required");
    database(path.join(agent, "sessions.db"), path.basename(agent));
    const hooks = path.join(agent, "hooks");
    const file = path.join(hooks, "rules.json");
    if (entry(hooks, true) && entry(file)) {
      const records = JSON.parse(fs.readFileSync(file, "utf8"));
      if (convert_hooks(records)) fs.writeFileSync(file, JSON.stringify(records));
    }
  }
  fs.renameSync(old, path.join(root, "blocks"));
}

const [flag, source, destination, ...extra] = process.argv.slice(2);
if (flag !== "--offline" || !source || !destination || extra.length) {
  throw new Error("Usage: node scripts/migrate-blocks.mjs --offline SOURCE NEW_SIBLING");
}
const root = fs.realpathSync(source);
const output = path.resolve(destination);
if (path.dirname(root) !== fs.realpathSync(path.dirname(output)) || root === path.dirname(root)) throw new Error("sibling_required");
if (!entry(path.join(root, "powers"), true)) throw new Error("powers_directory_required");
const runtime = await load_layout_runtime();
const lease = runtime.RootLease.acquire_write(root);
try {
  if (entry(path.join(root, "block-conversion.pending"))) throw new Error("incomplete_source");
  runtime.assert_shared_data_layout(root, "powers");
  fs.mkdirSync(output, { mode: 0o700 });
  const pending = path.join(output, "block-conversion.pending");
  fs.writeFileSync(pending, "incomplete", { flag: "wx", mode: 0o600 });
  for (const name of fs.readdirSync(root)) {
    // 协调数据库绑定源根身份；运行期进程和套接字不能复制到新根。
    if (name === "runtimes") continue;
    fs.cpSync(path.join(root, name), path.join(output, name), {
      recursive: true, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true,
    });
  }
  convert_copy(output);
  runtime.assert_shared_data_layout(output, "blocks");
  fs.unlinkSync(pending);
  console.log("Blocks copy ready. Original data retained.");
} finally { lease.release(); }
