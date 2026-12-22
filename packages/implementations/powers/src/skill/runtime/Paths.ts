/** 调用时才解析共享技能来源。City 优先，随后是当前项目和用户目录。 */
import path from "node:path";
import type { SkillRoot, SkillRootSource } from "@/skill/types/SkillRoot.js";
import { expand_home } from "./Utils.js";

/** 项目内 skill 相对路径。 */
const PROJECT_SKILLS_RELATIVE = path.join(".agents", "skills");

/** 用户目录 skill 相对路径。 */
const HOME_SKILLS_RELATIVE = path.join(".agents", "skills");

/**
 * 一次扫描所需的全部环境事实。
 */
export interface SkillRootContext {
  /** 当前 City 共享目录。 */
  city_skill_dir: string;
  /**
   * 当前 Workspace 根目录绝对路径；无项目会话时省略。
   */
  workspace_path?: string;
  /**
   * 用户目录绝对路径。
   *
   * 说明（中文）
   * - 由调用方传入，便于测试与沙箱环境替换。
   */
  home_path: string;
}

/** 把绝对路径中的用户目录折叠为 `~`，用于稳定展示。 */
function collapse_home(value: string, home_path: string): string {
  const home = String(home_path || "").trim();
  const normalized = path.normalize(value);
  if (!home) return normalized;
  const relative = path.relative(path.resolve(home), normalized);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return normalized;
  return relative ? `~/${relative}` : "~";
}

/**
 * 解析单个来源的扫描根。
 *
 * 关键点（中文）：返回 null 表示当前上下文没有该来源，调用方应跳过。
 */
export function resolve_skill_root(
  source: SkillRootSource,
  context: SkillRootContext,
): SkillRoot | null {
  if (source === "city") {
    const skill_dir = String(context.city_skill_dir || "").trim();
    if (!skill_dir) return null;
    return {
      source,
      resolved: path.normalize(skill_dir),
      display: collapse_home(skill_dir, context.home_path),
      priority: 10,
    };
  }

  if (source === "project") {
    if (!context.workspace_path) return null;
    const resolved = path.resolve(context.workspace_path, PROJECT_SKILLS_RELATIVE);
    return {
      source,
      resolved: path.normalize(resolved),
      display: PROJECT_SKILLS_RELATIVE,
      priority: 20,
    };
  }

  const resolved = path.join(expand_home("~", context.home_path), HOME_SKILLS_RELATIVE);
  return {
    source,
    resolved: path.normalize(resolved),
    display: `~/${HOME_SKILLS_RELATIVE}`,
    priority: 30,
  };
}

/**
 * 解析一次查询实际要扫描的根集合。
 *
 * 算法（中文）
 * 1) `city` 只返回 City 共享根。
 * 2) `project` / `home` 只返回对应来源。
 * 3) `all` 返回三者，并按优先级去重与排序。
 */
export function resolve_skill_roots(
  scope: "city" | "project" | "home" | "all",
  context: SkillRootContext,
): SkillRoot[] {
  const sources: SkillRootSource[] =
    scope === "all" ? ["city", "project", "home"] : [scope];

  const roots: SkillRoot[] = [];
  for (const source of sources) {
    const root = resolve_skill_root(source, context);
    if (root) roots.push(root);
  }
  return roots.sort((left, right) => left.priority - right.priority);
}
