/** 技能的独立React入口，不引入其他图标。 */
import { skill_definition } from "../../definitions/skill";
import { create_icon } from "../create_icon";
import type { IconProps } from "../../types/react";
export const SkillIcon = create_icon<IconProps>(skill_definition);
