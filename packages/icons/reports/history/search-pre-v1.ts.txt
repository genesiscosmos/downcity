/** 搜索：柄端固定，镜头轻扫并回位；镜面与短高光表达材质，不把整图旋转。 */
import type { IconDefinition } from "../types/definition";
import { default_motion } from "../core/motion";
import { story_motion } from "../core/story_motion";
import { surface_style, detail_style, symbol_nodes } from "../core/material";
export const search_definition: IconDefinition = {
  id: "search", label: "搜索", layered: true, motion: default_motion,
  draw: ({ times, amplitude, curve, variant }) => {
    const story = story_motion(times.front, amplitude, curve);
    // 镜头先向回看一眼，再循线找到位置；柄端不动，余韵只留给镜面。
    const scan = -story.prepare * 0.45 + story.action - story.follow * 0.35 + story.settle * 0.1;
    const x = +(10.5 + scan * 0.75).toFixed(3);
    const y = +(10.5 - scan * 0.35).toFixed(3);
    return [
      ...symbol_nodes("handle", `M${x + 4.3} ${y + 4.3} L19.75 19.75`, variant),
      { key: "lens", part: "front", tag: "path", d: `M${x + 6} ${y} A6 6 0 1 1 ${x - 6} ${y} A6 6 0 1 1 ${x + 6} ${y} Z`, ...surface_style(variant, "front") },
      ...(variant === "layered" ? [{ key: "reflection", part: "detail" as const, tag: "path" as const, d: `M${x - 3.7} ${y - 0.7} Q${x - 3.2} ${y - 3.6} ${x - 0.7} ${y - 3.8}`, ...detail_style(variant, "highlight") }] : []),
    ];
  },
};
