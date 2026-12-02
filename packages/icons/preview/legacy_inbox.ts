/** 收件盘：固定盘沿遮挡整张下移的纸，不缩短纸张，不让内容穿透前板。 */
import type { IconDefinition } from "../src/types/definition";
import { default_motion } from "../src/core/motion";
import { story_motion } from "../src/core/story_motion";
import { surface_style, detail_style } from "../src/core/material";
export const legacy_inbox_definition: IconDefinition = {
  id: "inbox", label: "收件箱", layered: true,
  motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.content, amplitude, curve);
    const y = +(4.5 - story.prepare * 0.65 + story.action * 3.2 + story.settle * 0.12).toFixed(3);
    // 盘沿在纸张进入之后才承重；底座固定，不跟纸张一起下沉。
    const give = +(Math.sin(Math.min(1, story.follow / Math.max(amplitude, 0.001)) * Math.PI) * amplitude * 0.35).toFixed(3);
    const tray = `M3 13.5 H7.5 L9 ${16 + give} H15 L16.5 13.5 H21 V17.5 Q21 19.5 19 19.5 H5 Q3 19.5 3 17.5 Z`;
    if (variant === "outline") return [
      { key: "cavity", part: "back", tag: "path", d: "M3 13.5 L5 10 Q5.5 9 6.5 9 M17.5 9 Q18.5 9 19 10 L21 13.5" },
      { key: "letter", part: "content", tag: "path", d: `M7 13.5 V${y + 1.5} Q7 ${y} 8.5 ${y} H15.5 Q17 ${y} 17 ${y + 1.5} V13.5`, ...detail_style(variant) },
      { key: "letter-lines", part: "content", tag: "path", d: `M10 ${y + 3.5} H14`, ...detail_style(variant) },
      { key: "tray", part: "front", tag: "path", d: tray },
    ];
    return [
      { key: "cavity", part: "back", tag: "path", d: "M6.5 9 H17.5 Q18.5 9 19 10 L21 14 V17.5 Q21 19.5 19 19.5 H5 Q3 19.5 3 17.5 V14 L5 10 Q5.5 9 6.5 9 Z", ...surface_style(variant, "back") },
      { key: "letter", part: "content", tag: "path", d: `M8.5 ${y} H15.5 Q17 ${y} 17 ${y + 1.5} V${y + 9} H7 V${y + 1.5} Q7 ${y} 8.5 ${y} Z`, ...surface_style(variant, "paper") },
      { key: "letter-lines", part: "content", tag: "path", d: `M10 ${y + 3.5} H14`, ...detail_style(variant) },
      { key: "tray", part: "front", tag: "path", d: tray, ...surface_style(variant, "front") },
      { key: "rim", part: "front", tag: "path", d: "M4.5 14.35 H7 M17 14.35 H19.5", ...detail_style(variant, "highlight") },
    ];
  },
};
