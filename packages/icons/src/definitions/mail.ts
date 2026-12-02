/** 邮件线面母版：一笔信封轮廓，一个下垂封口色面；不以多条折线或信纸增加复杂度。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const mail_definition: IconDefinition = {
  id: "mail", label: "邮件", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    return [
      { key: "front", part: "front", tag: "path", d: "M6 7.5 H18 Q19 7.5 18.2 8.25 L12.8 13 Q12 13.7 11.2 13 L5.8 8.25 Q5 7.5 6 7.5 Z", ...(outline ? { stroke_width: token.stroke.detail } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: "M5 5.5 H19 Q21 5.5 21 7.5 V16.5 Q21 18.5 19 18.5 H5 Q3 18.5 3 16.5 V7.5 Q3 5.5 5 5.5 Z", stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
