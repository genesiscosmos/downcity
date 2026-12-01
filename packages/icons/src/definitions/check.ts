/** 确认：笔画收笔再绘入；点击只是图形演示，成功事实由父控件拥有。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { symbol_nodes } from "../core/material";
export const check_definition: IconDefinition = {
  id: "check", label: "确认", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    // 认真落笔：先收一下，再把尾笔写完，末端只有极小的安定。
    const trace = 1 - Math.min(1, story.prepare) * 0.7 - Math.min(1, Math.max(0, story.action - story.follow)) * 0.55 + story.settle * 0.015;
    return symbol_nodes("tick", `M5.5 12 L9.5 16 L${9.5 + trace * 9} ${16 - trace * 9}`, variant);
  },
};
