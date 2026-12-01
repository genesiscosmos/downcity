/** 复制：圆角双页，固定背页，前页沿左下分离；不自行切换成功状态。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, detail_style } from "../core/material";
export const copy_definition: IconDefinition = {
  id: "copy", label: "复制", layered: true,
  motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    // 先对齐再递出副本；背页留在原位，不把两页一起抖。
    const shift = +(-story.prepare * 0.22 + story.action * 0.72 + story.settle * 0.04).toFixed(3);
    return [
      { key: "back", part: "back", tag: "path", d: variant === "outline" ? "M8 6 V5 Q8 3.5 9.5 3.5 H18 Q19.5 3.5 19.5 5 V13.5 Q19.5 15 18 15 H17" : "M9.5 3.5 H18 Q19.5 3.5 19.5 5 V13.5 Q19.5 15 18 15 H9.5 Q8 15 8 13.5 V5 Q8 3.5 9.5 3.5 Z", ...surface_style(variant, "back") },
      { key: "front", part: "front", tag: "path", d: `M${6 - shift} ${8 + shift} H${13.5 - shift} Q${15 - shift} ${8 + shift} ${15 - shift} ${9.5 + shift} V${18.5 + shift} Q${15 - shift} ${20 + shift} ${13.5 - shift} ${20 + shift} H${6 - shift} Q${4.5 - shift} ${20 + shift} ${4.5 - shift} ${18.5 + shift} V${9.5 + shift} Q${4.5 - shift} ${8 + shift} ${6 - shift} ${8 + shift} Z`, ...surface_style(variant, "paper") },
      ...(variant === "layered" ? [{ key: "page-line", part: "front" as const, tag: "path" as const, d: `M${7.5 - shift} ${12 + shift} H${12 - shift} M${7.5 - shift} ${15 + shift} H${10.5 - shift}`, ...detail_style(variant) }] : []),
    ];
  },
};
