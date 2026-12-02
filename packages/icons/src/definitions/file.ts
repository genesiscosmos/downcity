/** 文件线面母版：斜肩纸页与单块内嵌面；仅静态，不用折角和文字增加内部线。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const file_definition: IconDefinition = {
  id: "file", label: "文件", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const page = "M7 3.5 H13.5 L19 9 V18.5 Q19 20.5 17 20.5 H7 Q5 20.5 5 18.5 V5.5 Q5 3.5 7 3.5 Z";
    if (variant === "outline") return [{ key: "page", part: "front", tag: "path", d: page, stroke_width: token.stroke.outline }];
    return [
      { key: "plane", part: "content", tag: "path", d: "M8.25 10.5 H15.75 Q17 10.5 17 11.75 V17.25 Q17 18.5 15.75 18.5 H8.25 Q7 18.5 7 17.25 V11.75 Q7 10.5 8.25 10.5 Z", fill: "front", no_stroke: true },
      { key: "page", part: "front", tag: "path", d: page, stroke: "currentColor", stroke_width: token.stroke.color_contour },
    ];
  },
};
