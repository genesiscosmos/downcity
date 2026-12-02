/** 搜索线面母版：圆环接短柄组成单一连续线，一块镜面与轮廓保持2单位offset。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const search_definition: IconDefinition = {
  id: "search", label: "搜索", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const lens = "M16.75 10.75 A6.25 6.25 0 1 1 4.25 10.75 A6.25 6.25 0 1 1 16.75 10.75 Z";
    if (variant === "outline") return [
      { key: "handle", part: "back", tag: "path", d: "M15.25 15.5 L20 20.25", stroke_width: token.stroke.outline },
      { key: "lens", part: "front", tag: "path", d: lens, stroke_width: token.stroke.outline },
    ];
    return [
      { key: "glass", part: "content", tag: "path", d: "M14.75 10.75 A4.25 4.25 0 1 1 6.25 10.75 A4.25 4.25 0 1 1 14.75 10.75 Z", fill: "front", no_stroke: true },
      { key: "contour", part: "front", tag: "path", d: "M20 20.25 L14.92 15.17 A6.25 6.25 0 1 1 6.08 6.33 A6.25 6.25 0 1 1 14.92 15.17", stroke: "currentColor", stroke_width: token.stroke.color_contour },
    ];
  },
};
