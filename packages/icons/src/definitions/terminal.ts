/** 终端：深色屏面与上沿反光；光标一次输入再停，不产生真实命令。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, detail_style } from "../core/material";
export const terminal_definition: IconDefinition = {
  id: "terminal", label: "终端", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.content, amplitude, curve);
    // 提示符先应声，随后光标打出一小段，最后停住，不无休止闪烁。
    const input = story.follow;
    const prompt = -story.prepare * 0.25 + story.action * 0.45;
    return [
      { key: "frame", part: "back", tag: "path", d: "M5 4.75 H19 Q21 4.75 21 6.75 V17.25 Q21 19.25 19 19.25 H5 Q3 19.25 3 17.25 V6.75 Q3 4.75 5 4.75 Z", ...surface_style(variant, "back") },
      { key: "prompt", part: "content", tag: "path", d: `M7 9 L${10 + prompt} 12 L7 15`, ...detail_style(variant), stroke: variant === "layered" ? "paper" : "currentColor" },
      { key: "cursor", part: "content", tag: "path", d: `M${12.5 + input * 0.9} 15 H${16 + input * 1.2}`, ...detail_style(variant), stroke: variant === "layered" ? "paper" : "currentColor" },
      ...(variant === "layered" ? [{ key: "top-light", part: "detail" as const, tag: "path" as const, d: "M5.5 5.7 H18.5", ...detail_style(variant, "highlight"), opacity: 0.6 }] : []),
    ];
  },
};
