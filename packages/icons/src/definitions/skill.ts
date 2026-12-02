/** 技能：熟悉的斜向胶囊，单一半片色面表达可装配的能力，不增加分割描边。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const skill_definition: IconDefinition = {
  id: "skill", label: "技能", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    const contour = "M4.606 12.606 L12.606 4.606 A4.8 4.8 0 0 1 19.394 11.394 L11.394 19.394 A4.8 4.8 0 0 1 4.606 12.606 Z";
    // 内面沿胶囊圆端退2单位，斜切边本身完成分区，不再叠中线。
    const front = "M6.02 14.02 L10.02 10.02 L13.98 13.98 L9.98 17.98 A2.8 2.8 0 0 1 6.02 14.02 Z";
    return [
      { key: "front", part: "front", tag: "path", d: front, ...(outline ? { stroke_width: token.stroke.outline } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: contour, stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
