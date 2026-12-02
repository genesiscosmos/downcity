/** 三图研究的最小材质原语：有限纵向渐变、底沿色带与贴底软影；无外部URL/任意markup。 */
import type { IconPaint, IconNode } from "../types/definition";
import { resolve_paint } from "./paint";
const study_paints: Readonly<Partial<Record<IconPaint, string>>> = {
  back: "var(--icon-back, color-mix(in srgb, currentColor 88%, white))",
  edge: "var(--icon-edge, color-mix(in srgb, currentColor 90%, white))",
  front: "var(--icon-front, color-mix(in srgb, currentColor 32%, white))",
  paper: "var(--icon-paper, color-mix(in srgb, currentColor 3%, white))",
  ink: "var(--icon-ink, color-mix(in srgb, currentColor 86%, white))",
  highlight: "var(--icon-highlight, color-mix(in srgb, currentColor 5%, white))",
};
/** 原创母版为轻微明度变化的哑光面，不复用历史研究的底沿色带。 */
const core_paints: Readonly<Partial<Record<IconPaint, string>>> = {
  back: "var(--icon-back, color-mix(in srgb, currentColor 72%, white))",
  edge: "var(--icon-edge, color-mix(in srgb, currentColor 84%, black))",
  front: "var(--icon-front, color-mix(in srgb, currentColor 28%, white))",
  paper: "var(--icon-paper, color-mix(in srgb, currentColor 6%, white))",
  ink: "var(--icon-ink, color-mix(in srgb, currentColor 90%, black))",
  highlight: "var(--icon-highlight, color-mix(in srgb, currentColor 12%, white))",
};
/** 材质策略只改变本图，旧稿不被顺手换色。 */
export function surface_paint(role?: IconPaint, materials: boolean | "core" = false): string | undefined {
  const fallback = resolve_paint(role);
  return materials && role ? (materials === "core" ? core_paints : study_paints)[role] ?? fallback : fallback;
}
/** 拒绝URL、空白、事件属性；调用者负责前缀在合并文档内唯一。 */
export function validate_prefix(prefix: string): string {
  if (typeof prefix !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,100}$/.test(prefix)) throw new TypeError("材质ID前缀必须是1–101个安全字母数字/下划线/连字符");
  return prefix;
}
/** React useId转换为单射的安全字符序列，不能用简单删符号造成碰撞。 */
export function react_prefix(id: string): string {
  return "dc-" + Array.from(id, (char) => char.codePointAt(0)!.toString(16)).join("-");
}
export function surface_fill(node: IconNode, prefix: string, materials: boolean | "core" = false): string | undefined {
  return node.surface ? `url(#${validate_prefix(prefix)}-${node.surface})` : surface_paint(node.fill, materials);
}
/** 固定白名单defs字符串；React与静态共用，绝不接受用户源码或路径插入。 */
export function surface_defs(prefix: string, materials: boolean | "core" = true): string {
  validate_prefix(prefix);
  const gradient = (name: string, stops: readonly (readonly [string, string])[]) => `<linearGradient id="${prefix}-${name}" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">${stops.map(([offset,color]) => `<stop offset="${offset}" stop-color="${color}"/>`).join("")}</linearGradient>`;
  if (materials === "core") return gradient("back", [["0%", "color-mix(in srgb, currentColor 65%, white)"], ["100%", surface_paint("back", "core")!]])
    + gradient("front", [["0%", "color-mix(in srgb, currentColor 22%, white)"], ["100%", surface_paint("front", "core")!]])
    + gradient("paper", [["0%", "color-mix(in srgb, currentColor 3%, white)"], ["100%", surface_paint("paper", "core")!]])
    + `<filter id="${prefix}-contact" x="-35%" y="-35%" width="170%" height="190%" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0.45" stdDeviation="0.4" flood-color="${surface_paint("edge", "core")}" flood-opacity="0.18"/></filter>`;
  const front = surface_paint("front", true)!;
  const back = surface_paint("back", true)!;
  const paper = surface_paint("paper", true)!;
  return gradient("back", [["0%", "color-mix(in srgb, currentColor 60%, white)"], ["100%", back]])
    + gradient("front", [["0%", "color-mix(in srgb, currentColor 17%, white)"], ["88%", front], ["89%", "color-mix(in srgb, currentColor 43%, white)"], ["100%", "color-mix(in srgb, currentColor 36%, white)"]])
    + gradient("paper", [["0%", "color-mix(in srgb, currentColor 1%, white)"], ["100%", paper]])
    + `<filter id="${prefix}-contact" x="-35%" y="-45%" width="170%" height="210%" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="0.65" stdDeviation="0.65" flood-color="${surface_paint("edge", true)}" flood-opacity="0.2"/></filter>`;
}
