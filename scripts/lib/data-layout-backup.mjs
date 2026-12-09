/** 迁移前完整备份业务根；运行租约和 IPC 属于进程协调，不复制、不恢复。 */
import fs from "node:fs";
import path from "node:path";
import { inventory, assert_inventory, backup_entry } from "./data-layout-files.mjs";

const options = { allow_links: true };

/** 不跟随技能等业务链接；链接目标原样保存，备份内部不读取外部文件。 */
export function backup_data_root(root, backup) {
  const entries = fs.readdirSync(root).filter(name => name !== "runtimes").sort().map(source => ({
    source, inventory: inventory(path.join(root, source), options),
  }));
  for (const entry of entries) backup_entry(path.join(root, entry.source), path.join(backup, "files", entry.source), entry.inventory, options);
  // 复制完成后再次确认原根，拒绝未持有租约的旧写入者在备份期间变更数据。
  const names = fs.readdirSync(root).filter(name => name !== "runtimes").sort();
  if (JSON.stringify(names) !== JSON.stringify(entries.map(entry => entry.source))) throw new Error("layout_source_changed_during_backup");
  for (const entry of entries) assert_inventory(path.join(root, entry.source), entry.inventory, options);
  return entries;
}

/** 校验完整备份，拒绝回执路径穿越；备份保存原始字节与链接，不将链接当作归属。 */
export function verify_root_backup(backup, entries) {
  if (!Array.isArray(entries) || new Set(entries.map(entry => entry.source)).size !== entries.length) throw new Error("layout_backup_inventory_invalid");
  for (const entry of entries) {
    if (typeof entry.source !== "string" || !entry.source || entry.source === "." || entry.source === ".." || /[/\\]/u.test(entry.source) || entry.source === "runtimes") throw new Error("layout_backup_inventory_invalid");
    assert_inventory(path.join(backup, "files", entry.source), entry.inventory, options);
  }
}
