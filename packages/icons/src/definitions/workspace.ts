/** 工作空间：资源工具箱。连续提手轮廓区别于文件夹，不暗示必须是本地目录。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const workspace_definition: IconDefinition = {
  id: "workspace", label: "工作空间", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    // 提手属于同一条外轮廓；不另叠小盒、连线或品牌几何。
    const contour = "M8 6.5 V4.75 Q8 3.25 9.5 3.25 H14.5 Q16 3.25 16 4.75 V6.5 H18.75 Q21 6.5 21 8.75 V18.5 Q21 20.75 18.75 20.75 H5.25 Q3 20.75 3 18.5 V8.75 Q3 6.5 5.25 6.5 H8 Z";
    const front = "M6.25 10 H17.75 Q19 10 19 11.25 V17.5 Q19 18.75 17.75 18.75 H6.25 Q5 18.75 5 17.5 V11.25 Q5 10 6.25 10 Z";
    return [
      { key: "front", part: "front", tag: "path", d: front, ...(outline ? { stroke_width: token.stroke.outline } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: contour, stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
