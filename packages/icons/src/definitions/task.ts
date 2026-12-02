/** 任务：一笔夹板轮廓与一个勾形色面。勾说明待办类别，不表示运行已成功。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const task_definition: IconDefinition = {
  id: "task", label: "任务", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    return [
      { key: "front", part: "front", tag: "path", d: "M7.5 12.25 L9 10.75 L11.25 13 L15.5 8.75 L17 10.25 L11.25 16 Z", ...(outline ? { stroke_width: token.stroke.detail } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: "M8.5 5.5 V4.5 Q8.5 3 10 3 H14 Q15.5 3 15.5 4.5 V5.5 H17 Q19 5.5 19 7.5 V18.5 Q19 20.5 17 20.5 H7 Q5 20.5 5 18.5 V7.5 Q5 5.5 7 5.5 H8.5 Z", stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
