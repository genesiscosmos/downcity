/** 所有 Skill 读取统一经过来源校验。禁止技能根和文档指向授权范围之外。 */
import fs from "node:fs";
import path from "node:path";
import type { SkillRootSource } from "../types/SkillRoot.js";

/** 根目录的上级由宿主绑定；不允许 .agents 或 skills 是外部目录的别名。 */
export function verified_skill_root(source: SkillRootSource, root: string): string {
  const base = source === "city" ? path.dirname(root) : path.dirname(path.dirname(root));
  const expected = path.join(fs.realpathSync(base), path.relative(base, root));
  if (fs.realpathSync(root) !== expected) throw new Error("Invalid skill root");
  return expected;
}

/** 搜索仅读取有界的元数据前缀，正文只在明确 lookup / 查看时加载。 */
export function read_skill_file(source: SkillRootSource, root: string, filename: string, metadata = false): string {
  const canonical = verified_skill_root(source, root);
  const target = fs.realpathSync(filename);
  const parts = path.relative(canonical, target).split(path.sep);
  if (parts.length !== 2 || parts[0].startsWith(".") || parts[1] !== "SKILL.md" || !fs.lstatSync(target).isFile()) throw new Error("Invalid skill path");
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error("Invalid skill file");
    const buffer = Buffer.alloc(Math.min(stat.size, metadata ? 16384 : stat.size));
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString("utf8", 0, length);
  } finally { fs.closeSync(fd); }
}
