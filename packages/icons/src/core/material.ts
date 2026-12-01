/** 两种外观的有限线重/材质映射；outline只用currentColor且无填充，几何仍由各definition拥有。 */
import type { IconNode, IconVariant, IconPaint } from "../types/definition";
import { icon_tokens } from "./design_tokens";
/** 实体表面细边，避免把线稿粗蓝边套在材质面上。 */
export function surface_style(variant: IconVariant, fill: IconPaint): Pick<IconNode, "fill" | "stroke" | "stroke_width"> {
  return variant === "layered"
    ? { fill, stroke: "edge", stroke_width: icon_tokens.stroke.material_edge }
    : { fill: "none", stroke: "currentColor", stroke_width: icon_tokens.stroke.boundary };
}
/** 内部结构和亮边共用角色，轮廓模式不染色；亮边应由定义按需要添加。 */
export function detail_style(variant: IconVariant, role: "ink" | "highlight" = "ink"): Pick<IconNode, "stroke" | "stroke_width"> {
  return { stroke: variant === "layered" ? role : "currentColor", stroke_width: variant === "layered" ? (role === "highlight" ? icon_tokens.stroke.highlight : icon_tokens.stroke.material_detail) : icon_tokens.stroke.detail };
}
/** 小符号的有色细脊：只有两层笔画，不给勾/叉/方向符号硬贴纸张。 */
export function symbol_nodes(key: string, d: string, variant: IconVariant): readonly IconNode[] {
  if (variant === "outline") return [{ key, part: "front", tag: "path", d, stroke: "currentColor" }];
  return [
    { key: `${key}-edge`, part: "front", tag: "path", d, stroke: "edge", stroke_width: icon_tokens.stroke.symbol_edge },
    { key, part: "front", tag: "path", d, stroke: "front", stroke_width: icon_tokens.stroke.symbol_face },
  ];
}
