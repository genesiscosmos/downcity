/** 通讯：手持对讲机的天线与声窗，区别于对话气泡；不把广播弧拆成多笔。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const messenger_definition: IconDefinition = {
  id: "messenger", label: "通讯", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    return [
      { key: "front", part: "front", tag: "path", d: "M9.25 10 H14.75 Q16 10 16 11.25 V15.75 Q16 17 14.75 17 H9.25 Q8 17 8 15.75 V11.25 Q8 10 9.25 10 Z", ...(outline ? { stroke_width: token.stroke.detail } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: "M8 7.5 V3.5 H10 V7.5 H16 Q18 7.5 18 9.5 V18.5 Q18 20.5 16 20.5 H8 Q6 20.5 6 18.5 V9.5 Q6 7.5 8 7.5 Z", stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
