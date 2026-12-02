/** 设置：六齿连续轮廓与中心色盘。减少齿数，保证14px仍有明确的齿轮负形。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const settings_definition: IconDefinition = {
  id: "settings", label: "设置", layered: true, materials: "core", motion_enabled: false,
  draw: ({ variant }) => {
    const outline = variant === "outline";
    // 每个齿角留0.3的圆转，连续单笔，不用多段短线模拟齿轮。
    const contour = "M8.047 6.26 L9.005 5.706 Q9.265 5.556 9.347 5.268 L9.871 3.422 Q9.953 3.133 10.253 3.133 H13.747 Q14.047 3.133 14.129 3.422 L14.653 5.268 Q14.735 5.556 14.995 5.706 L15.953 6.26 Q16.213 6.41 16.504 6.336 L18.364 5.867 Q18.655 5.794 18.805 6.054 L20.552 9.08 Q20.702 9.339 20.493 9.555 L19.157 10.932 Q18.948 11.147 18.948 11.447 V12.553 Q18.948 12.853 19.157 13.068 L20.493 14.445 Q20.702 14.661 20.552 14.92 L18.805 17.946 Q18.655 18.206 18.364 18.133 L16.504 17.664 Q16.213 17.59 15.953 17.74 L14.995 18.294 Q14.735 18.444 14.653 18.732 L14.129 20.578 Q14.047 20.867 13.747 20.867 H10.253 Q9.953 20.867 9.871 20.578 L9.347 18.732 Q9.265 18.444 9.005 18.294 L8.047 17.74 Q7.787 17.59 7.496 17.664 L5.636 18.133 Q5.345 18.206 5.195 17.946 L3.448 14.92 Q3.298 14.661 3.507 14.445 L4.843 13.068 Q5.052 12.853 5.052 12.553 V11.447 Q5.052 11.147 4.843 10.932 L3.507 9.555 Q3.298 9.339 3.448 9.08 L5.195 6.054 Q5.345 5.794 5.636 5.867 L7.496 6.336 Q7.787 6.41 8.047 6.26 Z";
    return [
      { key: "front", part: "front", tag: "path", d: "M15.25 12 A3.25 3.25 0 1 1 8.75 12 A3.25 3.25 0 1 1 15.25 12 Z", ...(outline ? { stroke_width: token.stroke.outline } : { fill: "front" as const, no_stroke: true }) },
      { key: "contour", part: "back", tag: "path", d: contour, stroke: "currentColor", stroke_width: outline ? token.stroke.outline : token.stroke.color_contour },
    ];
  },
};
