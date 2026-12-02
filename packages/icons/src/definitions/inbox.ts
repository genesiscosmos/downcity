/** 收件箱线面母版：单一带凹口托盘轮廓加内嵌面，不堆信纸或来件动作。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const inbox_definition: IconDefinition = {
  id: "inbox", label: "收件箱", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const tray = "M5 6.5 H8 V8 Q8 9.5 9.5 9.5 H14.5 Q16 9.5 16 8 V6.5 H19 Q21 6.5 21 8.5 V17.5 Q21 19.5 19 19.5 H5 Q3 19.5 3 17.5 V8.5 Q3 6.5 5 6.5 Z";
    if (variant === "outline") return [{ key: "tray", part: "front", tag: "path", d: tray, stroke_width: token.stroke.outline }];
    return [
      { key: "plane", part: "content", tag: "path", d: "M6.25 11.5 H17.75 Q19 11.5 19 12.75 V16.25 Q19 17.5 17.75 17.5 H6.25 Q5 17.5 5 16.25 V12.75 Q5 11.5 6.25 11.5 Z", fill: "front", no_stroke: true },
      { key: "tray", part: "front", tag: "path", d: tray, stroke: "currentColor", stroke_width: token.stroke.color_contour },
    ];
  },
};
