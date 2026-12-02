/** 新增是操作符号例外：正交两笔，不造多余色面。 */
import type { IconDefinition } from "../types/definition";
import { static_tokens as token } from "../core/design_tokens";
export const plus_definition: IconDefinition = {
  id: "plus", label: "新增", layered: true, motion_enabled: false,
  draw: ({ variant }) => [{ key: "mark", part: "front", tag: "path", d: "M12 5 V19 M5 12 H19", stroke: "currentColor", stroke_width: variant === "outline" ? token.stroke.outline : token.stroke.color_contour }],
};
