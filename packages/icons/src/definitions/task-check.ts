/** 任务清单：纸面固定，勾线收笔再绘入；动作只作示意，不改变任务事实。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, symbol_nodes } from "../core/material";
export const task_check_definition: IconDefinition = {
  id: "task-check", label: "任务", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    const trace = 1 - Math.min(1, story.prepare) * 0.72 - Math.min(1, Math.max(0, story.action - story.follow)) * 0.5;
    const clip = +(Math.sin(Math.min(1, story.action / Math.max(amplitude, 0.001)) * Math.PI) * amplitude * 0.3).toFixed(3);
    const tick = `M8 12 L10.5 14.5 L${10.5 + trace * 5.5} ${14.5 - trace * 5.5}`;
    return [
      { key: "sheet", part: "front", tag: "path", d: variant === "outline" ? "M8 4.5 H7 Q5 4.5 5 6.5 V18.5 Q5 20.5 7 20.5 H17 Q19 20.5 19 18.5 V6.5 Q19 4.5 17 4.5 H16" : "M7 4.5 H17 Q19 4.5 19 6.5 V18.5 Q19 20.5 17 20.5 H7 Q5 20.5 5 18.5 V6.5 Q5 4.5 7 4.5 Z", ...surface_style(variant, "paper") },
      { key: "clip", part: "content", tag: "path", d: `M10 ${3.5 - clip} H14 Q15 ${3.5 - clip} 15 4.5 V6 H9 V4.5 Q9 ${3.5 - clip} 10 ${3.5 - clip} Z`, ...surface_style(variant, "front") },
      ...symbol_nodes("tick", tick, variant),
    ];
  },
};
