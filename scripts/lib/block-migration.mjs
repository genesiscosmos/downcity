import fs from "node:fs";
import path from "node:path";
import { check_catalog, convert_database, convert_hooks, convert_notifications } from "./block-storage-conversion.mjs";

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

export function convert_copy(root) {
  if (!entry(path.join(root, "powers"), true)) throw new Error("powers_directory_required");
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
    const legacy = path.join(notification, "notifications.json");
    const file = path.join(shared, "notifications.json");
    const rows = entry(data, true) && entry(shared, true) && entry(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
    if (entry(legacy)) {
      // 只归档明确早于当前收件箱的快照，避免覆盖已更新或重新引入已清理的通知。
      const previous = JSON.parse(fs.readFileSync(legacy, "utf8"));
      const archive = path.join(notification, "notifications.legacy.json");
      if (!Array.isArray(rows) || !rows.length || !Array.isArray(previous) || entry(archive)
        || !rows.every(row => Number.isSafeInteger(row.created_at))) throw new Error("notification_layout_migration_required");
      const earliest = rows.reduce((min, row) => Math.min(min, row.created_at), Infinity);
      if (!previous.every(row => Number.isSafeInteger(row.created_at) && row.created_at < earliest)) {
        throw new Error("notification_layout_migration_required");
      }
      fs.renameSync(legacy, archive);
    }
    if (rows !== undefined) fs.writeFileSync(file, JSON.stringify(convert_notifications(rows)));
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

/** 调用方持有根写租约。只替换转换器涉及的数据，保留原件和根目录身份。 */
export function migrate_blocks(root, assert_layout) {
  const marker = path.join(root, "block-conversion.pending");
  if (entry(marker) || entry(path.join(root, "works-conversion.pending"))) throw new Error("incomplete_source");
  assert_layout(root, "powers");
  if (!entry(path.join(root, "powers"), true)) throw new Error("powers_directory_required");
  const backup = fs.mkdtempSync(`${root}.before-blocks-`);
  const stage = path.join(backup, "staging");
  fs.mkdirSync(stage, { mode: 0o700 });
  const databases = ["city.db", "city.db-wal", "city.db-shm", "city.db-journal"];
  const names = ["powers", "agents", ...databases];
  const undo = [];
  try {
    for (const name of [...names, "city"]) {
      const source = path.join(root, name);
      if (!entry(source, !databases.includes(name))) continue;
      fs.cpSync(source, path.join(stage, name), {
        recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: fs.constants.COPYFILE_FICLONE,
      });
    }
    convert_copy(stage);
    assert_layout(stage, "blocks");
    // 发布期间阻止崩溃后的半成品被宿主打开。失败按改名的逆序恢复。
    fs.writeFileSync(marker, backup, { flag: "wx", mode: 0o600 });
    function move(from, to) {
      if (!fs.existsSync(from)) return;
      fs.renameSync(from, to);
      undo.push(() => fs.renameSync(to, from));
    }
    try {
      for (const name of names) move(path.join(root, name), path.join(backup, name));
      for (const name of ["blocks", "agents", ...databases]) move(path.join(stage, name), path.join(root, name));
      assert_layout(root, "blocks");
      fs.unlinkSync(marker);
    } catch (error) {
      for (const restore of undo.reverse()) restore();
      fs.unlinkSync(marker);
      throw error;
    }
    return backup;
  } catch (error) {
    throw new Error(`${error.message} (${backup})`, { cause: error });
  }
}
