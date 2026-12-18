/**
 * MarkdownView 的流程图外观。Pele 负责分层、避让和路径，SDK 只在进入布局缓存前
 * 修饰它已生成的 SVG。使用 SVG 属性和根节点变量，保证全屏与独立 PNG 能复用；
 * 用户通过 style、classDef 设置的内联样式优先于这些默认属性。
 */

import type { TextMeasurer } from "pele";

/** step 让 Pele 在分层时预留正交走线空间，折角由引擎按可用长度圆滑处理。 */
export const flowchart_defaults = { curve: "step", nodeSpacing: 38, rankSpacing: 38 };

/**
 * 在分层前给文字留出横向空间，避免事后放大节点遮住箭头。Pele 用同一个接口测量
 * 整行、换行片段和富文本片段，因此额外宽度按字宽限制，短片段不会重复累加整份留白。
 * 画布不可用时交给 Pele 的内置测量器。缓存只活到当前布局完成，字体切换无需同步清理。
 */
export function flowchart_measurer(owner: Document, family: string, mono: string, font_size: number, max_width: number): TextMeasurer | undefined {
  const context = owner.createElement("canvas").getContext("2d");
  if (!context) return undefined;
  const widths = new Map<string, number>();
  const allowance = Math.max(0, Math.min(font_size * 2, (max_width - 300) / 6));
  return {
    width(text, size, style) {
      const key = `${size}:${style}:${text}`;
      const cached = widths.get(key);
      if (cached !== undefined) return cached;
      // Pele 的 TextMeasurer 样式位：粗体、斜体、等宽。
      context.font = `${style & 2 ? "italic " : ""}${style & 1 ? 700 : 500} ${size}px ${style & 4 ? mono : family}`;
      const width = context.measureText(text).width;
      const extra = size < font_size ? 10 : allowance;
      const measured = width + Math.min(width / 2, extra);
      widths.set(key, measured);
      return measured;
    },
  };
}

/**
 * Pele 的实心箭头由尖端和两个底角构成。按原方向把尖端向后收 4px，
 * 用短线接回引擎预留的线尾。只识别三角形，保留圆点、叉号和未知标记。
 */
function open_arrow(marker: SVGPathElement): void {
  const path = marker.getAttribute("d") ?? "";
  if (!/^M[-\d.,]+L[-\d.,]+L[-\d.,]+Z$/.test(path)) return;
  const [x, y, x1, y1, x2, y2] = path.slice(1, -1).split(/[L,]/).map(Number);
  if (x == null || y == null || x1 == null || y1 == null || x2 == null || y2 == null) return;
  const dx = x - (x1 + x2) / 2;
  const dy = y - (y1 + y2) / 2;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  marker.setAttribute("transform", `translate(${x} ${y}) rotate(${angle})`);
  marker.setAttribute("d", "M-8,-3.25L-4,0L-8,3.25M-4,0H-7");
  marker.setAttribute("stroke", marker.getAttribute("fill") ?? "var(--_l)");
  marker.setAttribute("stroke-linejoin", "round");
  marker.setAttribute("stroke-dasharray", "none");
  marker.setAttribute("fill", "none");
}

/** 保持标签中心和文字基线不动，扩展底色，遮住穿过标签的连线。 */
function style_label(rect: SVGRectElement): void {
  const height = Number(rect.getAttribute("height"));
  const y = Number(rect.getAttribute("y"));
  rect.setAttribute("y", String(y - 3));
  rect.setAttribute("height", String(height + 6));
  rect.setAttribute("rx", String((height + 6) / 2));
  rect.setAttribute("stroke", "var(--flow-accent-border)");
  rect.setAttribute("fill", "var(--flow-label-background)");
}

/** 只为显式标注的节点指定语义色，不从用户文字或节点顺序猜测状态。 */
function style_node(node: SVGGElement): void {
  const tone = ["warning", "success", "accent"].find((name) => node.classList.contains(name));
  if (!tone) return;
  node.setAttribute("fill", "var(--_fg)");
  for (const shape of node.querySelectorAll(':scope > [fill="var(--_s)"]')) {
    shape.setAttribute("fill", "var(--flow-" + tone + "-fill)");
    shape.setAttribute("stroke", "var(--flow-" + tone + "-border)");
  }
}

/** 使用未挂载的模板处理 Pele 输出；不读取布局，避免渲染时强制回流。 */
export function style_flowchart(svg: string, owner: Document): string {
  const template = owner.createElement("template");
  template.innerHTML = svg;
  const root = template.content.querySelector("svg.pele-flowchart");
  if (!root) return svg;
  for (const group of root.querySelectorAll(".pele-nodes, .pele-edge-labels")) {
    group.setAttribute("fill", "var(--flow-text)");
    group.setAttribute("font-weight", "500");
  }
  root.querySelectorAll<SVGGElement>(".pele-nodes > .pele-node").forEach(style_node);
  root.querySelectorAll<SVGRectElement>(".pele-edge-label > rect").forEach(style_label);
  root.querySelectorAll<SVGPathElement>(".pele-edge > path.pele-marker").forEach(open_arrow);
  return template.innerHTML;
}
