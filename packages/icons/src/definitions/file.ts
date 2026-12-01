/** 文件：页脚固定，页顶与折角轻展；演示纸页结构，不写入打开/成功事实。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, detail_style } from "../core/material";
export const file_definition: IconDefinition = {
  id: "file", label: "文件", layered: true,
  motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.detail, amplitude, curve);
    // 先把页角收住，再摊开交付；纸页上沿比角慢半拍，页脚不漂移。
    const unfolding = -story.prepare * 0.35 + story.action + story.settle * 0.1;
    const bow = -story.prepare * 0.1 + story.follow * 0.4;
    const fold_x = +(13 + unfolding * 0.9).toFixed(3);
    const fold_y = +(9.25 - unfolding * 0.9).toFixed(3);
    return [
      { key: "page", part: "front", tag: "path", d: `M7.25 3.5 Q10 ${3.5 - bow} ${fold_x} 3.5 L18.75 ${fold_y} V18.5 Q18.75 20.5 16.75 20.5 H7.25 Q5.25 20.5 5.25 18.5 V5.5 Q5.25 3.5 7.25 3.5 Z`, ...surface_style(variant, "paper") },
      { key: "fold", part: "detail", tag: "path", d: `M${fold_x} 3.5 V${fold_y - 1} Q${fold_x} ${fold_y} ${fold_x + 1} ${fold_y} H18.75`, ...surface_style(variant, "front") },
      { key: "lines", part: "content", tag: "path", d: "M8.75 13 H15.25 M8.75 16.5 H13.25", ...detail_style(variant) },
      ...(variant === "layered" ? [{ key: "fold-light", part: "detail" as const, tag: "path" as const, d: `M${fold_x + 0.7} ${fold_y - 2.3} V${fold_y - 0.7} H17.5`, ...detail_style(variant, "highlight") }] : []),
    ];
  },
};
