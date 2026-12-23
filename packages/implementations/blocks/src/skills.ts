/**
 * `@downcity/blocks/skills` 独立公开入口。
 *
 * 关键点（中文）
 * - 只导出 SkillsBlock，不加载其他内建 block 的入口模块。
 * - 适合扩展运行时按需加载 Skill 能力，避免无关 block 的依赖进入 bundle。
 */

export { SkillsBlock } from "./skill/Block.js";
export type {
  ResolvedSkillBlockOptions,
  SkillBlockListPayload,
  SkillBlockLookupPayload,
  SkillBlockOptions,
  SkillBlockScope,
} from "./skill/types/SkillBlock.js";
