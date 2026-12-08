/**
 * Presentation 的声明式 SVG 目录。
 * 几何与颜色经白名单校验后映射为原生 SVG；没有 HTML、URL、样式或脚本插槽。
 * SvgAction 通过公开 useTriggerAction 接入当前 Renderer，鼠标与键盘共用同一动作链。
 * 每幅图最多 1000 个节点、16 层组，坐标限制 ±10000，路径最多 512 个命令。
 */
import { createElement, useContext } from "react";
import { PresentationActivationContext, PresentationFormContext, snapshot_presentation_form } from "./PresentationActions.js";
import { action, defineComponent, useFormName, useTriggerAction, type ElementNode } from "@openuidev/react-lang";
import { z } from "zod";
import { use_presentation_disabled } from "./PresentationInteraction.js";

const coordinate = z.number().finite().min(-10000).max(10000);
const length = z.number().finite().min(0).max(10000);
const color = z.enum(["none", "foreground", "muted", "primary", "background", "border", "destructive", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"]);
const paint = {
  fill: color.optional().describe("Semantic fill token, default none."),
  stroke: color.optional().describe("Semantic stroke token, default foreground."),
  stroke_width: z.number().finite().min(0).max(50).optional().describe("Stroke width in viewBox units, default 2."),
};
const drawing_names = new Set(["G", "SvgAction", "Circle", "Rect", "Line", "Path", "Polyline", "Polygon", "SvgText"]);
const children = z.array(z.any()).max(1000).describe("SVG primitives or groups only; maximum 1000 total nodes and 16 group levels.");

/** 颜色值仅来自 Desktop 语义与图表令牌；宿主缺少某个图表令牌时回退到语义色。 */
function resolve_color(value: z.infer<typeof color> | undefined, fallback: string): string {
  if (!value) return fallback;
  if (value === "none") return "none";
  if (value === "muted") return "var(--muted-foreground)";
  if (value.startsWith("chart-")) return `var(--${value}, var(--${["primary", "primary", "muted-foreground", "foreground", "destructive"][Number(value.slice(6)) - 1]}))`;
  return `var(--${value})`;
}

/** 同时限制整个子树，避免逐组校验导致总量预算被重复使用。 */
function check_children(nodes: unknown[]): void {
  let remaining = 1000;
  function visit(items: unknown[], depth: number, interactive = false): void {
    if (depth > 16) throw new Error("SVG groups exceed 16 levels");
    for (const item of items) {
      if (Array.isArray(item)) { visit(item, depth + 1, interactive); continue; }
      if (item == null || item === false) continue;
      if (--remaining < 0) throw new Error("SVG exceeds 1000 nodes");
      const node = item as ElementNode;
      if (!node || node.type !== "element" || !drawing_names.has(node.typeName)) throw new Error("Svg accepts drawing primitives only");
      if (node.typeName === "G" || node.typeName === "SvgAction") {
        if (!Array.isArray(node.props.children)) throw new Error("SVG group requires children");
        if (interactive && node.typeName === "SvgAction") throw new Error("SvgAction groups cannot be nested");
        visit(node.props.children, depth + 1, interactive || node.typeName === "SvgAction");
      }
    }
  }
  visit(nodes, 0);
}

/** SVG path 的命令、参数数量与每个数字都独立检查，不把未解析字符串交给浏览器。 */
function check_path(value: string): string {
  if (value.length > 16000 || !/^\s*[Mm]/.test(value)) throw new Error("SVG path must start with M and fit 16000 characters");
  const tokens = value.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  if (value.replace(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[\s,]/g, "")) throw new Error("Invalid SVG path token");
  const counts: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let index = 0;
  let commands = 0;
  while (index < tokens.length) {
    const command = tokens[index++]!.toUpperCase();
    const count = counts[command];
    if (count === undefined || ++commands > 512) throw new Error("Invalid or excessive SVG path commands");
    const start = index;
    while (index < tokens.length && !/^[A-Za-z]$/.test(tokens[index]!)) index++;
    const values = tokens.slice(start, index).map(Number);
    if (values.some((number) => !Number.isFinite(number) || Math.abs(number) > 10000) || (count === 0 ? values.length !== 0 : !values.length || values.length % count !== 0)) throw new Error("Invalid SVG path arguments");
    if (command === "A") for (let offset = 0; offset < values.length; offset += 7) {
      if (values[offset]! < 0 || values[offset + 1]! < 0 || ![0, 1].includes(values[offset + 3]!) || ![0, 1].includes(values[offset + 4]!)) throw new Error("Invalid SVG arc arguments");
    }
    commands += count ? values.length / count - 1 : 0;
    if (commands > 512) throw new Error("SVG exceeds 512 path segments");
  }
  return value;
}

const SVG = defineComponent({
  name: "Svg",
  props: z.object({
    children,
    width: z.number().finite().min(1).max(2000).describe("Logical viewBox width; drawing scales down to container width."),
    height: z.number().finite().min(1).max(2000).describe("Logical viewBox height; preserves the drawing aspect ratio."),
    label: z.string().trim().min(1).max(500).describe("Accessible description of the whole diagram."),
  }),
  description: "Responsive labelled SVG diagram. Compose drawing primitives only; use SvgAction for clickable regions. Leave room inside viewBox for labels.",
  component: ({ props, renderNode }) => {
    const values = SVG.props.parse(props);
    check_children(values.children);
    // group 保留内部按钮在辅助技术中的可访问性；img 会把子节点合并为单张图片。
    return createElement("svg", { viewBox: `0 0 ${values.width} ${values.height}`, width: values.width, role: "group", "aria-label": values.label, className: "downcity-presentation-svg", style: { width: "100%", maxWidth: values.width, height: "auto", aspectRatio: `${values.width}/${values.height}` } }, renderNode(values.children));
  },
});
const GROUP = defineComponent({
  name: "G",
  props: z.object({ children, x: coordinate.optional().describe("Horizontal translation, default 0."), y: coordinate.optional().describe("Vertical translation, default 0."), rotate: z.number().finite().min(-360).max(360).optional().describe("Rotation in degrees around the translated origin.") }),
  description: "SVG group with optional translation and rotation.",
  component: ({ props, renderNode }) => {
    const values = GROUP.props.parse(props);
    return createElement("g", { transform: `translate(${values.x ?? 0} ${values.y ?? 0}) rotate(${values.rotate ?? 0})` }, renderNode(values.children));
  },
});
const SVG_ACTION = defineComponent({
  name: "SvgAction",
  props: z.object({
    children,
    label: z.string().trim().min(1).max(200).describe("Accessible action name, e.g. Select load force."),
    action: action().describe("Local Set/Reset or ToAssistant action; same state store as other controls."),
    pressed: z.boolean().optional().describe("Optional selected/toggled state for aria-pressed; bind to the selected item."),
  }),
  description: "Interactive SVG group. Click, Enter or Space fires action once. Disabled during generation or submission. Do not nest SvgAction groups. Include a filled hit target of at least 24x24 units.",
  component: ({ props, renderNode }) => {
    // action() 使用语言标记；求值后的 ActionPlan 由运行时提供，不重新按旧 JSON action 联合类型解析。
    const { children: nodes, label, pressed } = SVG_ACTION.props.omit({ action: true }).parse(props);
    const disabled = use_presentation_disabled();
    const trigger_action = useTriggerAction();
    const form_name = useFormName();
    const record_activation = useContext(PresentationActivationContext);
    const fields = useContext(PresentationFormContext);
    const activate = () => {
      if (disabled) return;
      record_activation({ label, actions: [props.action], form_values: snapshot_presentation_form(fields) });
      void trigger_action(label, form_name, props.action);
    };
    return createElement("g", {
      role: "button", tabIndex: disabled ? -1 : 0, "aria-label": label, "aria-disabled": disabled, "aria-pressed": pressed,
      className: "downcity-presentation-svg-action",
      onClick: (event) => { event.stopPropagation(); activate(); },
      onKeyDown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); if (!event.repeat) activate(); } },
    }, renderNode(nodes));
  },
});
const CIRCLE = defineComponent({
  name: "Circle",
  props: z.object({ cx: coordinate.describe("Centre x coordinate."), cy: coordinate.describe("Centre y coordinate."), r: length.describe("Nonnegative radius."), ...paint }),
  description: "SVG circle.",
  component: ({ props }) => { const values = CIRCLE.props.parse(props); return createElement("circle", { cx: values.cx, cy: values.cy, r: values.r, fill: resolve_color(values.fill, "none"), stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2 }); },
});
const RECT = defineComponent({
  name: "Rect",
  props: z.object({ x: coordinate.describe("Left coordinate."), y: coordinate.describe("Top coordinate."), width: length.describe("Nonnegative width."), height: length.describe("Nonnegative height."), ...paint, radius: length.optional().describe("Corner radius, default 0.") }),
  description: "SVG rectangle, optionally rounded.",
  component: ({ props }) => { const values = RECT.props.parse(props); return createElement("rect", { x: values.x, y: values.y, width: values.width, height: values.height, rx: values.radius ?? 0, fill: resolve_color(values.fill, "none"), stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2 }); },
});
const LINE = defineComponent({
  name: "Line",
  props: z.object({ x1: coordinate.describe("Start x."), y1: coordinate.describe("Start y."), x2: coordinate.describe("End x."), y2: coordinate.describe("End y."), stroke: paint.stroke, stroke_width: paint.stroke_width }),
  description: "SVG line segment.",
  component: ({ props }) => { const values = LINE.props.parse(props); return createElement("line", { x1: values.x1, y1: values.y1, x2: values.x2, y2: values.y2, stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2, strokeLinecap: "round" }); },
});
const PATH = defineComponent({
  name: "Path",
  props: z.object({ d: z.string().max(16000).describe("SVG path beginning with M; standard M/L/H/V/C/S/Q/T/A/Z commands, at most 512 segments."), ...paint }),
  description: "SVG path with bounded coordinates and validated command arguments.",
  component: ({ props }) => { const values = PATH.props.parse(props); return createElement("path", { d: check_path(values.d), fill: resolve_color(values.fill, "none"), stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2 }); },
});
const points_schema = z.array(z.number().finite().min(-10000).max(10000)).min(4).max(1024).refine((points) => points.length % 2 === 0, "Expected x,y pairs").describe("Flat coordinate pairs [x1,y1,x2,y2,...], at most 512 points.");
const POLYLINE = defineComponent({
  name: "Polyline",
  props: z.object({ points: points_schema, stroke: paint.stroke, stroke_width: paint.stroke_width }),
  description: "SVG connected line segments; flat x,y coordinate pairs.",
  component: ({ props }) => { const values = POLYLINE.props.parse(props); return createElement("polyline", { points: values.points.join(" "), fill: "none", stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2 }); },
});
const POLYGON = defineComponent({
  name: "Polygon",
  props: z.object({ points: points_schema.min(6), ...paint }),
  description: "SVG closed polygon; at least three x,y pairs.",
  component: ({ props }) => { const values = POLYGON.props.parse(props); return createElement("polygon", { points: values.points.join(" "), fill: resolve_color(values.fill, "none"), stroke: resolve_color(values.stroke, "var(--foreground)"), strokeWidth: values.stroke_width ?? 2 }); },
});
const SVG_TEXT = defineComponent({
  name: "SvgText",
  props: z.object({ text: z.string().max(500).describe("Plain text label; no markup."), x: coordinate.describe("Text x coordinate."), y: coordinate.describe("Text baseline y coordinate."), fill: color.optional().describe("Text semantic color, default foreground."), size: z.number().finite().min(8).max(72).optional().describe("Font size in viewBox units, default 14."), anchor: z.enum(["start", "middle", "end"]).optional().describe("Horizontal text anchor, default start.") }),
  description: "SVG plain text. Keep labels short and inside the viewBox; provide nearby prose for detailed explanations.",
  component: ({ props }) => { const values = SVG_TEXT.props.parse(props); return createElement("text", { x: values.x, y: values.y, fill: resolve_color(values.fill, "var(--foreground)"), fontSize: values.size ?? 14, textAnchor: values.anchor ?? "start" }, values.text); },
});

/** 单一组件来源，同时用于 React 渲染、服务端 catalog 与生成提示。 */
export const PRESENTATION_DRAWING_COMPONENTS = [SVG, GROUP, SVG_ACTION, CIRCLE, RECT, LINE, PATH, POLYLINE, POLYGON, SVG_TEXT];
