/** 对话：尾巴固定、气泡向上轻展，文本横向展开；只是点击演示，不创建消息。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, detail_style } from "../core/material";
export const message_definition: IconDefinition = {
  id: "message", label: "对话", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    // 先短暂收住，像在听；气泡回应后，内容才跟进，不同时拉长全部部件。
    const lift = +(-story.prepare * 0.55 + story.action * 1.1 + story.settle * 0.12).toFixed(3);
    const reply = +(story.follow * 1).toFixed(3);
    const top = 4.75 - lift;
    const body = `M5.5 ${top} H18.5 Q20.5 ${top} 20.5 ${top + 2} V14.25 Q20.5 16.25 18.5 16.25 H10 L6 19.25 V16.25 H5.5 Q3.5 16.25 3.5 14.25 V${top + 2} Q3.5 ${top} 5.5 ${top} Z`;
    return [
      ...(variant === "layered" ? [{ key: "back", part: "back" as const, tag: "path" as const, d: "M3.5 7 H20.5 V15 Q20.5 17.25 18.5 17.25 H10 L6 20.25 V17.25 H5.5 Q3.5 17.25 3.5 15 Z", ...surface_style(variant, "back") }] : []),
      { key: "body", part: "front", tag: "path", d: body, ...surface_style(variant, "front") },
      { key: "text", part: "content", tag: "path", d: `M8 ${9 - lift * 0.5} H${16 + reply} M8 ${12.5 - lift * 0.5} H${13 + reply * 1.625}`, ...detail_style(variant) },
      ...(variant === "layered" ? [{ key: "top-light", part: "front" as const, tag: "path" as const, d: `M6 ${top + 0.85} H18`, ...detail_style(variant, "highlight") }] : []),
    ];
  },
};
