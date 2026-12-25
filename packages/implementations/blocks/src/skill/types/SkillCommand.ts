/**
 * Skill 命令协议类型。
 *
 * 关键点（中文）
 * - 统一描述 skill list / lookup 的 block action 数据结构。
 * - 这些类型不绑定具体实现模块，避免再次退回到历史 service 目录。
 */

import type { SkillBlockScope } from "@/skill/types/SkillBlock.js";

/**
 * skill 摘要信息。
 */
export type SkillSummary = {
  /**
   * skill 稳定标识，通常等于目录名。
   */
  id: string;
  /**
   * skill 展示名称。
   */
  name: string;
  /**
   * skill 简要描述。
   */
  description: string;
  /**
   * skill 所属扫描根来源类型。
   */
  source: import("./SkillRoot.js").SkillRootSource;
  /**
   * skill 所属扫描根的绝对路径。
   */
  source_root: string;
  /**
   * skill 目录的绝对路径。
   */
  directory_path: string;
  /**
   * `SKILL.md` 的绝对路径。
   */
  skill_md_path: string;
  /**
   * 该 skill 目录是否为软链接。
   */
  is_link: boolean;
  /**
   * 软链接指向的绝对路径；非软链接时不设置。
   */
  link_target?: string;
  /**
   * 归一化后的允许工具列表。
   */
  allowed_tools: string[];
};

/**
 * skill 列表响应。
 */
export type SkillListResponse = {
  /**
   * 本次列表读取是否成功。
   */
  success: true;
  /**
   * 本次读取实际使用的作用域。
   */
  scope: SkillBlockScope;
  /**
   * 当前作用域内可发现的 skill 摘要集合。
   */
  skills: SkillSummary[];
};

/**
 * skill lookup 请求。
 */
export type SkillLookupRequest = {
  /**
   * 待读取的 skill 名称或标识。
   */
  name: string;
};

/** 只有成功读取正文才能构造成功结果；失败分支不携带任何技能内容。 */
export type SkillLookupResponse = {
  /** 已命中技能并读取非空正文。 */
  success: true;
  /** 与正文来自同一次查询的技能摘要。 */
  skill: SkillSummary;
  /** 由具体调用入口决定如何使用的 SKILL.md 正文。 */
  content: string;
} | {
  /** 未命中或未能读取有效正文。 */
  success: false;
  /** 可向调用者返回的查找失败原因。 */
  error: string;
};
