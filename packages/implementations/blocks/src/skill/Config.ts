/**
 * SkillBlock 构造参数归一化工具。
 *
 * 关键点（中文）
 * - 只归一化宿主和构造参数提供的配置，不读取项目配置。
 * - 作用域由 共享目录与 action 参数表达，因此这里只处理 ignore。
 * - 这里只做默认值与复制，不做文件系统扫描。
 */

import type {
  ResolvedSkillBlockOptions,
  SkillBlockOptions,
} from "@/skill/types/SkillBlock.js";

/**
 * skill block 默认构造参数。
 */
export const DEFAULT_SKILL_BLOCK_OPTIONS: ResolvedSkillBlockOptions = {
  ignore: [],
};

/**
 * 读取并归一化 SkillBlock 构造参数。
 */
export function resolveSkillBlockOptions(
  options?: SkillBlockOptions | null,
): ResolvedSkillBlockOptions {
  return {
    ignore: Array.isArray(options?.ignore) ? [...options.ignore] : [],
  };
}
