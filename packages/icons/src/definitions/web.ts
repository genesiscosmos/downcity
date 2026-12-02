/** 浏览器：熟悉的窗口剪影与单一内容色面，避免靠多根经纬线画复杂地球。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const web_definition: IconDefinition = {
  id: "web", label: "浏览器", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    return [
      { key: "front", part: "front", tag: "path", d: "M6.25 9.5 H17.75 Q19 9.5 19 10.75 V16.25 Q19 17.5 17.75 17.5 H6.25 Q5 17.5 5 16.25 V10.75 Q5 9.5 6.25 9.5 Z", ...(outline ? { stroke_width: token.stroke.detail } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: "M5 4.5 H19 Q21 4.5 21 6.5 V17.5 Q21 19.5 19 19.5 H5 Q3 19.5 3 17.5 V6.5 Q3 4.5 5 4.5 Z", stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
