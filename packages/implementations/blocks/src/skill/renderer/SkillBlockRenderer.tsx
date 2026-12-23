/** Skill Block 统一注册：共享技能与独立详情视图。 */

import { SKILL_INPUT_RENDERER } from "./SkillInput.js";
import { skill_resource_mainview, skill_resource_view } from "./SkillResources.js";
import { skill_detail_view } from "./SkillDetailView.js";
import { define_block_renderer } from "@downcity/city/block/react";
import { SKILL_ACTIVITY_RENDERER } from "@/builtin/renderer/BuiltinActivity.js";

/** Skill Block Renderer 定义。 */
export const SKILL_BLOCK_RENDERER = define_block_renderer({
  activity: SKILL_ACTIVITY_RENDERER,
  input: SKILL_INPUT_RENDERER,
  mainview: skill_resource_mainview,

  views: [{ id: "skill_resource", label: "资源", component: skill_resource_view }, { id: "skill_detail", label: "Skill", component: skill_detail_view }],
});
