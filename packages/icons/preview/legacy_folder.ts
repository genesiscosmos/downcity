/** 文件夹：固定背板与底角，只有前板向外打开；三面足以解释容积。 */
import type { IconDefinition } from "../src/types/definition";
import { default_motion } from "../src/core/motion";
import { story_motion } from "../src/core/story_motion";
import { surface_style, detail_style } from "../src/core/material";
export const legacy_folder_definition: IconDefinition = {
  id: "folder", label: "文件夹", layered: true,
  motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    const opening = story.action + story.settle * 0.04;
    const paper_lift = +(story.follow * 0.55).toFixed(3);
    const top = +(9.25 - story.prepare * 0.3 + opening * 2.5).toFixed(3);
    const left = +(3.5 - opening * 0.4).toFixed(3);
    const right = +(20.5 + opening * 0.4).toFixed(3);
    // 底角坐标恒定；轮廓只画可见边段，材质使用实体前板遮挡纸张。
    const front = `M${left + 1.5} ${top} H${right - 1.5} Q${right} ${top} ${right - 0.2} ${top + 1.5} L19.7 17.75 Q19.5 19.25 18 19.25 H6 Q4.5 19.25 4.3 17.75 L${left + 0.2} ${top + 1.5} Q${left} ${top} ${left + 1.5} ${top} Z`;
    if (variant === "outline") return [
      { key: "back", part: "back", tag: "path", d: `M3.5 ${top} V6.75 Q3.5 4.75 5.5 4.75 H9 L11 6.75 H18.5 Q20.5 6.75 20.5 8.75 V${top}` },
      { key: "front", part: "front", tag: "path", d: front },
    ];
    return [
      { key: "back", part: "back", tag: "path", d: "M3.5 16.75 V6.75 Q3.5 4.75 5.5 4.75 H9 L11 6.75 H18.5 Q20.5 6.75 20.5 8.75 V16.75 Q20.5 19.25 18 19.25 H6 Q3.5 19.25 3.5 16.75 Z", ...surface_style(variant, "back") },
      { key: "paper", part: "content", tag: "path", d: `M7 ${10 - paper_lift} Q7 ${8.5 - paper_lift} 8.5 ${8.5 - paper_lift} H15.5 Q17 ${8.5 - paper_lift} 17 ${10 - paper_lift} V17 H7 Z`, ...surface_style(variant, "paper") },
      { key: "paper-line", part: "content", tag: "path", d: `M9 ${10.75 - paper_lift} H15`, ...detail_style(variant) },
      { key: "front", part: "front", tag: "path", d: front, ...surface_style(variant, "front") },
      { key: "lip", part: "front", tag: "path", d: `M${left + 2} ${top + 0.85} H${right - 2}`, ...detail_style(variant, "highlight") },
    ];
  },
};
