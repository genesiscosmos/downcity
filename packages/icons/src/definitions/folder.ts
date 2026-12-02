/** 文件夹线面母版：一条连续闭合轮廓与一块内嵌色面，不附加内部线或材质装饰。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const folder_definition: IconDefinition = {
  id: "folder", label: "文件夹", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    const rear = "M5.25 4.25 H8.5 Q9.2 4.25 9.7 4.75 L11.25 6.3 H18.75 Q21 6.3 21 8.55 V17.75 Q21 20 18.75 20 H5.25 Q3 20 3 17.75 V6.5 Q3 4.25 5.25 4.25 Z";
    // 前片左右及底部内收2；上沿同步退让，保持平行与独立色面。
    const front = outline
      ? "M5 11 Q5 9.75 6.25 9.75 H17.75 Q19 9.75 19 11"
      : "M6.25 9.75 H17.75 Q19 9.75 19 11 V16.75 Q19 18 17.75 18 H6.25 Q5 18 5 16.75 V11 Q5 9.75 6.25 9.75 Z";
    if (outline) return [
      { key: "back", part: "back", tag: "path", d: rear, stroke_width: token.stroke.outline },
      { key: "front", part: "front", tag: "path", d: front, stroke_width: token.stroke.outline },
    ];
    return [
      { key: "front", part: "front", tag: "path", d: front, fill: "front", no_stroke: true },
      { key: "back", part: "back", tag: "path", d: rear, stroke: "currentColor", stroke_width: token.stroke.color_contour },
    ];
  },
};
