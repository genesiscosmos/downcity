/** 更多是操作符号例外：三个实心点，不为凑色面加容器。 */
import type { IconDefinition } from "../types/definition";
export const more_definition: IconDefinition = {
  id: "more", label: "更多", layered: true, motion_enabled: false,
  draw: () => [{ key: "dots", part: "front", tag: "path", d: "M6.5 12 A1.25 1.25 0 1 1 4 12 A1.25 1.25 0 1 1 6.5 12 Z M13.25 12 A1.25 1.25 0 1 1 10.75 12 A1.25 1.25 0 1 1 13.25 12 Z M20 12 A1.25 1.25 0 1 1 17.5 12 A1.25 1.25 0 1 1 20 12 Z", fill: "currentColor", no_stroke: true }],
};
