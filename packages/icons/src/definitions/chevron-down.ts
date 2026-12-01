/** 方向状态：绕固定中心旋转，不把V压扁穿过零面积。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { symbol_nodes } from "../core/material";
export const chevron_down_definition: IconDefinition = {
  id: "chevron-down", label: "展开", layered: true,
  motion: default_motion,
  draw: ({ times, curve, variant }) => {
    const story = story_motion(times.front, 1, curve);
    const angle = (-story.prepare * 0.035 + story.action + story.settle * 0.016) * Math.PI;
    const point = (x: number, y: number) => `${+(12 + x * Math.cos(angle) - y * Math.sin(angle)).toFixed(3)} ${+(12 + x * Math.sin(angle) + y * Math.cos(angle)).toFixed(3)}`;
    return symbol_nodes("chevron", `M${point(-5, -2.5)} L${point(0, 2.5)} L${point(5, -2.5)}`, variant);
  },
};
