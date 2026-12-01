/** 无 DOM 的安全 SVG 输出；只序列化白名单属性。 */
import type { IconDefinition, StaticIconOptions } from "../types/definition";
import { evaluate_icon } from "./evaluate";
import { resolve_paint } from "./paint";
import { icon_tokens } from "./design_tokens";

function escape_xml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
}

export function get_static_svg(definition: IconDefinition, options: StaticIconOptions = {}): string {
  const size = options.size ?? 24;
  if (!Number.isFinite(size) || size < 1 || size > 4096) throw new TypeError("图标尺寸必须在 1–4096 之间");
  if (options.state !== undefined && options.state !== "rest" && !(definition.id === "folder" && options.state === "open")) throw new TypeError("不支持的图标状态");
  const nodes = evaluate_icon(definition, options.progress ?? (options.state === "open" ? 1 : 0), options.variant, options.motion_spec);
  const semantics = options.title ? `role="img" aria-label="${escape_xml(options.title)}"` : 'aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${options.variant === "layered" ? resolve_paint("edge") : "currentColor"}" stroke-width="${icon_tokens.stroke.boundary}" stroke-linecap="round" stroke-linejoin="round" focusable="false" ${semantics}>${options.title ? `<title>${escape_xml(options.title)}</title>` : ""}${nodes.map((node) => `<path d="${escape_xml(node.d)}"${node.fill ? ` fill="${resolve_paint(node.fill)}"` : ""}${node.no_stroke ? ' stroke="none"' : node.stroke ? ` stroke="${resolve_paint(node.stroke)}"` : ""}${node.stroke_width !== undefined ? ` stroke-width="${node.stroke_width}"` : ""}${node.opacity !== undefined ? ` opacity="${node.opacity}"` : ""}/>`).join("")}</svg>`;
}
