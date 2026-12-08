/**
 * 头像与创作图形共享的纯 SVG 序列化。
 * 只依赖图形数据和画布几何，供头像公共入口和浏览器编辑器复用，无 DOM 或下载副作用。
 */
import {board_path, board_size} from "../gallery/geometry";
import {CREAM, UI_INK} from "../gallery/colors";
import type {Mode} from "../types/geometry";
import type {Shape} from "../types/shapes";
function escape_attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function scene_to_svg(mode: Mode, shapes: readonly Shape[], pixel_width = 1024): string {
  validate_size(pixel_width);
  const box = board_size(mode), frame = board_path(mode);
  const body = shapes.map(shape => {
    const attributes = {d: shape.d, fill: shape.fill ?? "none", stroke: shape.stroke, "stroke-width": shape.stroke_width, "fill-rule": shape.fill_rule, "stroke-linecap": shape.cap ?? "round", "stroke-linejoin": "round"};
    return `<path ${Object.entries(attributes).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}="${escape_attribute(String(value))}"`).join(" ")}/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixel_width}" height="${pixel_width}" viewBox="0 0 ${box.w} ${box.h}"><defs><clipPath id="chamber"><path d="${frame}"/></clipPath></defs><g clip-path="url(#chamber)"><rect width="${box.w}" height="${box.h}" fill="${CREAM}"/>${body}</g><path d="${frame}" fill="none" stroke="${UI_INK}" stroke-width="2.25" stroke-linejoin="round"/></svg>`;
}
export function validate_size(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 8192) throw new RangeError("导出尺寸必须为 1–8192 的整数");
}
