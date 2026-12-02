/** 对话线面母版：气泡尾角负责识别，内嵌平面承接话语，不用文字线堆叠细节。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const message_definition: IconDefinition = {
  id: "message", label: "对话", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    const body = "M5 5.5 H19 Q21 5.5 21 7.5 V14.5 Q21 16.5 19 16.5 H10 L6 19.5 V16.5 H5 Q3 16.5 3 14.5 V7.5 Q3 5.5 5 5.5 Z";
    if (outline) return [
      { key: "body", part: "front", tag: "path", d: body, stroke_width: token.stroke.outline },
      { key: "text", part: "content", tag: "path", d: "M7.5 9.5 H16.5 M7.5 12.5 H13.5", stroke_width: token.stroke.detail },
    ];
    return [
      { key: "plane", part: "content", tag: "path", d: "M6.25 7.5 H17.75 Q19 7.5 19 8.75 V13.25 Q19 14.5 17.75 14.5 H6.25 Q5 14.5 5 13.25 V8.75 Q5 7.5 6.25 7.5 Z", fill: "front", no_stroke: true },
      { key: "body", part: "front", tag: "path", d: body, stroke: "currentColor", stroke_width: token.stroke.color_contour },
    ];
  },
};
