/** 关闭：两笔围绕同一交点有界收合再回位，不整体转圈或真正关闭宿主。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { symbol_nodes } from "../core/material";
export const close_definition: IconDefinition = {
  id: "close", label: "关闭", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    // 收好这一段：两笔先松开再合拢回位，交点始终固定。
    const close = -story.prepare * 0.2 + story.action - story.follow + story.settle * 0.06;
    const x = 5.5 + close * 0.65, y = 5.5 - close * 1.6;
    return symbol_nodes("cross", `M${12 - x} ${12 - y} L${12 + x} ${12 + y} M${12 + x} ${12 - y} L${12 - x} ${12 + y}`, variant);
  },
};
