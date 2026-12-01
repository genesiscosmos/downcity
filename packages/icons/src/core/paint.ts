/** 单一强调色派生六材质角色；前后明度、纸张与亮边不跟背景一起塌成线稿。 */
import type { IconPaint } from "../types/definition";

const paints: Readonly<Record<IconPaint, string>> = {
  currentColor: "currentColor",
  none: "none",
  back: "var(--icon-back, color-mix(in srgb, currentColor 78%, black))",
  front: "var(--icon-front, color-mix(in srgb, currentColor 42%, white))",
  paper: "var(--icon-paper, color-mix(in srgb, currentColor 5%, white))",
  edge: "var(--icon-edge, color-mix(in srgb, currentColor 76%, black))",
  ink: "var(--icon-ink, color-mix(in srgb, currentColor 82%, black))",
  highlight: "var(--icon-highlight, color-mix(in srgb, currentColor 9%, white))",
};

/** 两个渲染出口及图层检查器共用同一白名单，不接收任意颜色表达式。 */
export function resolve_paint(paint?: IconPaint): string | undefined {
  if (paint === undefined) return undefined;
  if (!Object.hasOwn(paints, paint)) throw new TypeError("未知色彩角色");
  return paints[paint];
}
