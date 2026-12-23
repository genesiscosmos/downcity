/**
 * Skill Block 协议类型。
 *
 * 关键点（中文）
 * - 对外 action 名称与 payload 类型统一放在 `types/`。
 * - 作用域由 City 共享目录 + action 参数表达，不再依赖构造参数。
 * - 该文件只描述协议，不承载发现、安装或 system 组装逻辑。
 */

import type { SkillDefinition } from "@/skill/types/SkillDefinition.js";
import type { SkillRootSource } from "@/skill/types/SkillRoot.js";

/**
 * skill block action 名称常量。
 */
export const SKILL_BLOCK_ACTIONS = {
  /**
   * 列出当前可发现的 skill。
   */
  list: "list",
  /**
   * 读取 skill 正文。
   */
  lookup: "lookup",
} as const;

/**
 * skill 列表可读取的作用域。
 *
 * 说明（中文）
 * - `city`：仅 City 共享目录。
 * - `project`：仅当前 Workspace 的 `.agents/skills`。
 * - `home`：仅用户目录的 `~/.agents/skills`。
 * - `all`：默认查询三者并集，同名时按 `city > project > home` 覆盖。
 */
export type SkillBlockScope =
  | "city"
  | Extract<SkillRootSource, "project" | "home">
  | "all";

/**
 * skill 列表输入。
 */
export type SkillBlockListPayload = {
  /** 可选的名称或描述关键字。 */
  query?: string;
  /**
   * 需要读取的作用域；省略时查询全部来源。
   */
  scope?: SkillBlockScope;
};

/**
 * skill 读取输入。
 */
export type SkillBlockLookupPayload = {
  /**
   * 待读取的 skill 名称或 id。
   */
  name: string;
  /**
   * 查找范围；省略时查询全部来源。
   */
  scope?: SkillBlockScope;
};

/**
 * skill 忽略规则。
 */
export type SkillBlockIgnoreRule =
  | string
  | RegExp
  | ((skill: SkillDefinition) => boolean);

/**
 * SkillBlock 构造参数。
 */
export interface SkillBlockOptions {
  /**
   * 忽略指定 skills。
   *
   * 说明（中文）
   * - 字符串会同时匹配 skill `id` 与 `name`。
   * - `RegExp` 可用于批量过滤。
   * - 函数返回 `true` 表示忽略该 skill。
   */
  ignore?: SkillBlockIgnoreRule[];
}

/**
 * 归一化后的 SkillBlock 构造参数。
 */
export interface ResolvedSkillBlockOptions {
  /**
   * 最终生效的 skill 忽略规则。
   */
  ignore: SkillBlockIgnoreRule[];
}
