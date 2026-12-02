/** 记忆：圆柱资料库的连续剪影与椭圆入口色面；不叠三层分割线。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const memory_definition: IconDefinition = {
  id: "memory", label: "记忆", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    return [
      { key: "front", part: "front", tag: "path", d: "M17 7 Q17 9 12 9 Q7 9 7 7 Q7 5 12 5 Q17 5 17 7 Z", ...(outline ? { stroke_width: token.stroke.detail } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: "M5 6 Q5 3.5 12 3.5 Q19 3.5 19 6 V18 Q19 20.5 12 20.5 Q5 20.5 5 18 Z", stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
