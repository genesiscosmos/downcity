/** 种子驱动的构图目录。空种子随机，非空确定性生成；官方标志不参与。 */
import type {Mode, Pt} from "../types/geometry";
import type {Shape} from "../types/shapes";
import type {Rng, FigureDraw, MarkDraw, GalleryShape, GalleryMark, GalleryPalette, GalleryParams, Composition, Composer, Named, Layout, Head, FieldPlan, Corner} from "../types/gallery";
export type {FigureDraw, MarkDraw, GalleryShape, GalleryMark, GalleryPalette, GalleryParams, Composition, Composer, FieldPlan, Corner} from "../types/gallery";
import { BLACK, CREAM, GRAY, INK, PLUM, ROSE, TAN, is_official_tricolor, luminance } from "./colors";
import { AVATAR, board_points, half_plane, } from "./geometry";
import { make_arc_stroke, make_capsule, make_eye, make_field, make_full, make_ghost, make_hook, make_line, make_mask, make_mound, uid, } from "./shapes";
/** 未知名称、空目录或重复名称的结构化错误；known 给出对应目录的合法名称。 */
export class GalleryError extends Error {
    /** 导致失败的目录维度。 */
    readonly dimension: "shape" | "mark" | "palette";
    /** 调用方传入或目录中非法的名称。 */
    readonly value: string;
    /** 失败维度的已知名称，供宿主生成选择或提示。 */
    readonly known: readonly string[];
    constructor(dimension: "shape" | "mark" | "palette", value: string, known: readonly string[]) {
        super(`Unknown ${dimension} "${value}". Known ${dimension}s: ${known.join(", ")}`);
        this.name = "GalleryError";
        this.dimension = dimension;
        this.value = value;
        this.known = known;
    }
}
/** 组合主体、装饰与配色目录；宿主通过 composer 决定这些部件如何布局。 */
export class Gallery {
    /** 主体目录的有序名称。 */
    readonly shape_names: readonly string[];
    /** 装饰目录的有序名称。 */
    readonly mark_names: readonly string[];
    /** 配色目录的有序名称。 */
    readonly palette_names: readonly string[];
    constructor(
        /** 主体模板目录；名称必须唯一且非空。 */
        readonly shapes: readonly GalleryShape[],
        /** 装饰模板目录；名称必须唯一且非空。 */
        readonly marks: readonly GalleryMark[],
        /** 配色目录；名称必须唯一且非空。 */
        readonly palettes: readonly GalleryPalette[],
        /** 将选定部件与种子随机函数组合为图形列表的纯函数。 */
        readonly composer: Composer,
    ) {
        this.shape_names = unique_names(shapes, "shape");
        this.mark_names = unique_names(marks, "mark");
        this.palette_names = unique_names(palettes, "palette");
    }
    generate(seed: string, params: GalleryParams = {}): Shape[] {
        const trimmed = seed.trim();
        const rng = trimmed ? rng_from(hash(trimmed)) : Math.random;
        const rolled_shape = pick(rng, this.shapes);
        const rolled_mark = pick(rng, this.marks);
        const rolled_palette = pick(rng, this.palettes);
        const shape = params.shape ? this.lookup(this.shapes, params.shape, "shape") : rolled_shape;
        const mark = params.mark ? this.lookup(this.marks, params.mark, "mark") : rolled_mark;
        const palette = params.palette ? this.lookup(this.palettes, params.palette, "palette") : rolled_palette;
        // 生成结果使用局部标识，重复生成同一名字时整份场景也保持一致。
        return this.composer({ rng, shape, mark, palette, mode: "avatar" }).map((item, index) => ({...item, id: `g${index}`}));
    }
    private lookup<T extends Named>(items: readonly T[], name: string, dimension: GalleryError["dimension"]): T {
        const found = items.find((item) => item.name === name);
        if (!found)
            throw new GalleryError(dimension, name, items.map((item) => item.name));
        return found;
    }
}
function unique_names(items: readonly Named[], dimension: GalleryError["dimension"]) {
    const names: string[] = [];
    for (const item of items) {
        if (!item.name.trim())
            throw new GalleryError(dimension, item.name, names);
        if (names.includes(item.name))
            throw new GalleryError(dimension, item.name, names);
        names.push(item.name);
    }
    if (names.length === 0)
        throw new GalleryError(dimension, "", []);
    return names;
}
function hash(str: string) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function rng_from(seed: number): Rng {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}
function pick<T>(rng: Rng, items: readonly T[]): T {
    return items[Math.floor(rng() * items.length) % items.length];
}
function clamp(n: number, a: number, b: number) {
    return Math.max(a, Math.min(b, n));
}
const LAYOUTS = ["plain", "horizon", "diagonal", "vertical", "corner", "band"] as const;
const SQUARE = AVATAR.w;
const EDGE = 28;
export const default_shapes: readonly GalleryShape[] = [
    {
        name: "scallop",
        draw: (fig) => [make_ghost({ x: fig.cx, y: fig.top, w: fig.w, h: fig.h, scallops: fig.w > 180 ? 3 : 2, color: fig.color })],
    },
    {
        name: "pillar",
        draw: (fig) => {
            const r = Math.min(fig.w * 0.22, fig.h * 0.16);
            const body_top = fig.top + r * 1.25;
            return [
                make_capsule({ x: fig.cx, y: body_top, w: fig.w * 0.44, h: Math.max(24, fig.top + fig.h - body_top), color: fig.color }),
                round_head(fig.cx, fig.top + r, r, fig.color, "pillar"),
            ];
        },
    },
    {
        name: "mound",
        draw: (fig) => mound_body(fig, "mound"),
    },
    {
        name: "twin",
        draw: (fig) => {
            const gap = fig.w * 0.23;
            const col = fig.w * 0.34;
            return [...column(fig.cx - gap, fig.top + fig.h * 0.16, col, fig.h * 0.84, fig.color), ...column(fig.cx + gap, fig.top, col, fig.h, fig.color)];
        },
    },
    {
        name: "block",
        draw: (fig) => [make_mask({ x: fig.cx, y: fig.top, w: fig.w, h: fig.h, color: fig.color })],
    },
    {
        name: "lean",
        draw: (fig) => {
            const r = Math.min(fig.w * 0.16, fig.h * 0.15);
            const head_x = fig.cx - fig.w * 0.06;
            const pts: Pt[] = [
                [head_x - fig.w * 0.16, fig.top + fig.h * 0.32],
                [head_x + fig.w * 0.32, fig.top + fig.h * 0.42],
                [fig.cx + fig.w * 0.14, fig.top + fig.h],
                [fig.cx - fig.w * 0.3, fig.top + fig.h * 0.88],
            ];
            return [polygon(pts, fig.color, "lean", fig.cx, fig.top, fig.w), round_head(head_x, fig.top + r, r, fig.color, "lean")];
        },
    },
    {
        name: "sit",
        draw: (fig) => mound_body(fig, "sit"),
    },
    {
        name: "shoulders",
        draw: (fig) => {
            const r = Math.min(fig.w * 0.145, fig.h * 0.22);
            const shoulder_top = fig.top + r * 1.35;
            return [
                make_mask({
                    x: fig.cx,
                    y: shoulder_top,
                    w: fig.w,
                    h: Math.max(20, fig.top + fig.h - shoulder_top),
                    color: fig.color,
                }),
                round_head(fig.cx, fig.top + r, r, fig.color, "shoulders"),
            ];
        },
    },
];
export const default_marks: readonly GalleryMark[] = [
    { name: "none", draw: () => [] },
    {
        name: "hook",
        draw: (m) => {
            const side = open_side(m);
            const x = m.cx + side * m.w * 0.04;
            const y = m.top + m.h * 0.26;
            const len = m.h * 0.42;
            const curl = side * m.w * 0.3;
            return [make_hook({ x, y, len, curl, width: 14, color: m.color })];
        },
    },
    {
        name: "arc",
        draw: (m) => {
            const room = m.top - EDGE;
            if (room > 40) {
                const y = m.top - 4;
                const half = Math.max(26, Math.min(m.w * 0.42, m.cx - EDGE - 10, SQUARE - EDGE - 10 - m.cx));
                return [
                    make_arc_stroke({
                        x1: m.cx - half,
                        y1: y,
                        cx: m.cx,
                        cy: y - Math.min(20, room - 14),
                        x2: m.cx + half,
                        y2: y,
                        width: 14,
                        color: m.color,
                    }),
                ];
            }
            const side = open_side(m);
            const x = clamp(m.cx + side * (m.w * 0.5 + 12), EDGE + 18, SQUARE - EDGE - 18);
            const y = m.top + m.h * 0.28;
            return [
                make_arc_stroke({
                    x1: x,
                    y1: y,
                    cx: x + side * 10,
                    cy: y + m.h * 0.16,
                    x2: x + side * 4,
                    y2: y + m.h * 0.34,
                    width: 14,
                    color: m.color,
                }),
            ];
        },
    },
    {
        name: "slash",
        draw: (m) => {
            const side = open_side(m);
            return [
                make_line([m.cx - side * m.w * 0.16, m.top + m.h * 0.4], [m.cx + side * m.w * 0.22, m.top + m.h * 0.76], m.color, 13, "mark"),
            ];
        },
    },
    {
        name: "bar",
        draw: (m) => {
            const y = Math.min(m.top + m.h + 14, SQUARE - EDGE);
            const half = Math.max(18, Math.min(m.w * 0.22, m.cx - EDGE, SQUARE - EDGE - m.cx));
            return [make_line([m.cx - half, y], [m.cx + half, y], m.color, 14, "mark")];
        },
    },
];
export const default_palettes: readonly GalleryPalette[] = [
    { name: "rose-ink", back: ROSE, front: INK },
    { name: "tan-plum", back: TAN, front: PLUM },
    { name: "gray-ink", back: GRAY, front: INK },
    { name: "plum-cream", back: PLUM, front: CREAM },
    { name: "ink-tan", back: INK, front: TAN },
    { name: "rose-plum", back: ROSE, front: PLUM },
    { name: "black-rose", back: BLACK, front: ROSE },
    { name: "tan-ink", back: TAN, front: INK },
    { name: "gray-rose", back: GRAY, front: ROSE },
    { name: "plum-tan", back: PLUM, front: TAN },
    { name: "ink-cream", back: INK, front: CREAM },
    { name: "rose-tan", back: ROSE, front: TAN },
    { name: "black-tan", back: BLACK, front: TAN },
    { name: "plum-rose", back: PLUM, front: ROSE },
];
export const chamber_composer: Composer = ({ rng, shape, mark, palette }) => {
    const board = board_points("avatar");
    let front = palette.front;
    if (is_official_tricolor([palette.back, front]))
        front = INK;
    const plan = field_plan(palette.back, front, rng);
    const slot = Math.floor(rng() * 3) - 1;
    const corner = plan.layout === "corner" ? corner_opposite(slot, plan.figure, plan.accent, rng) : undefined;
    const fields = layout_fields(board, plan.layout, plan.ground, plan.accent, rng, corner);
    const box = figure_box(shape.name, rng);
    const placed = place_box(box, rng, slot);
    const eye_roll = rng();
    const eyes = shape.name === "block" ? 2 : eye_roll < 0.22 ? 0 : eye_roll < 0.5 ? 1 : 2;
    const field_colors = fields.map((field) => field.fill).filter((color): color is string => Boolean(color));
    const shapes: Shape[] = [...fields, ...shape.draw({ rng, ...placed, color: plan.figure })];
    const eye_color = luminance(plan.figure) > 0.6 ? INK : CREAM;
    for (const head of heads(shape.name, placed.cx, placed.top, placed.w, placed.h)) {
        const r = clamp(head.spread * 0.38, 5, 9);
        if (eyes === 1)
            shapes.push(make_eye({ x: head.x, y: head.y, r, color: eye_color }));
        if (eyes >= 2) {
            shapes.push(make_eye({ x: head.x - head.spread, y: head.y, r, color: eye_color }));
            shapes.push(make_eye({ x: head.x + head.spread, y: head.y, r, color: eye_color }));
        }
    }
    const on_figure = luminance(plan.figure) > 0.55 ? INK : CREAM;
    const accent = mark.name === "arc" || mark.name === "bar" ? field_stroke(field_colors.length ? field_colors : [CREAM]) : on_figure;
    shapes.push(...mark.draw({ rng, ...placed, color: accent }));
    return guard(shapes);
};
export const icon_shapes: readonly GalleryShape[] = [
    { name: "arcs", draw: (fig) => arc_pair(fig.cx, fig.top + fig.h * 0.45, fig.w, fig.color) },
    { name: "hook", draw: (fig) => [make_hook({ x: fig.cx - fig.w * 0.08, y: fig.top + fig.h * 0.12, len: fig.h * 0.7, curl: fig.w * 0.34, width: 18, color: fig.color })] },
    { name: "chevron", draw: (fig) => chevron(fig.cx, fig.top + fig.h * 0.42, fig.w, fig.color) },
    { name: "bars", draw: (fig) => bars(fig.cx, fig.top + fig.h * 0.78, fig.w, fig.color, fig.rng) },
    { name: "ring", draw: (fig) => [ring(fig.cx, fig.top + fig.h * 0.48, fig.w * 0.34, fig.color)] },
    {
        name: "wedge",
        draw: (fig) => [
            polygon([
                [fig.cx - fig.w * 0.42, fig.top + fig.h * 0.78],
                [fig.cx, fig.top + fig.h * 0.16],
                [fig.cx + fig.w * 0.42, fig.top + fig.h * 0.78],
            ], fig.color, "wedge", fig.cx, fig.top, fig.w),
        ],
    },
    {
        name: "cross",
        draw: (fig) => [
            make_line([fig.cx - fig.w * 0.36, fig.top + fig.h * 0.48], [fig.cx + fig.w * 0.36, fig.top + fig.h * 0.48], fig.color, 18, "mark"),
            make_line([fig.cx, fig.top + fig.h * 0.16], [fig.cx, fig.top + fig.h * 0.8], fig.color, 18, "mark"),
        ],
    },
    { name: "slash", draw: (fig) => [make_line([fig.cx - fig.w * 0.34, fig.top + fig.h * 0.76], [fig.cx + fig.w * 0.32, fig.top + fig.h * 0.18], fig.color, 18, "mark")] },
];
export const icon_composer: Composer = ({ rng, shape, mark, palette }) => {
    const board = board_points("icon");
    let front = palette.front;
    if (is_official_tricolor([palette.back, front]))
        front = INK;
    const layout = pick(rng, ["plain", "horizon", "vertical", "bare"] as const);
    const fields = layout === "bare"
        ? []
        : layout === "plain"
            ? palette.back === CREAM
                ? []
                : [make_full(board, palette.back)]
            : layout_fields(board, layout, palette.back, front, rng);
    const field_colors = fields.map((field) => field.fill ?? CREAM);
    const figure = figure_color(field_colors.length ? field_colors : [CREAM], rng);
    const width = SQUARE * (0.4 + rng() * 0.1);
    const cx = SQUARE / 2 + (rng() - 0.5) * 18;
    const top = (SQUARE - width) / 2 + (rng() - 0.5) * 12;
    const shapes: Shape[] = [...fields, ...shape.draw({ rng, cx, top, w: width, h: width, color: figure })];
    if (mark.name !== "none") {
        const ground = field_colors[0] ?? CREAM;
        const accent = luminance(ground) > 0.6 ? INK : CREAM;
        const side = rng() > 0.5 ? 1 : -1;
        const mw = SQUARE * 0.2;
        shapes.push(...mark.draw({
            rng,
            cx: clamp(cx + side * width * 0.34, EDGE + mw, SQUARE - EDGE - mw),
            top: EDGE + 6,
            w: mw,
            h: mw,
            color: accent,
        }));
    }
    return guard(shapes);
};
export const gallery = new Gallery(default_shapes, default_marks, default_palettes, chamber_composer);
export const icon_gallery = new Gallery(icon_shapes, default_marks, default_palettes, icon_composer);
export function gallery_for(mode: Mode) {
    return mode === "icon" ? icon_gallery : gallery;
}
function mound_body(fig: FigureDraw, kind: string): Shape[] {
    const r = Math.min(fig.w * 0.155, fig.h * 0.2);
    const head_cy = fig.top + r;
    const bottom = fig.top + fig.h;
    const mound_top = head_cy;
    const mound_h = Math.max(28, bottom - mound_top);
    return [
        make_mound({ x: fig.cx, y: mound_top + mound_h / 2, w: fig.w, h: mound_h, color: fig.color }),
        round_head(fig.cx, head_cy, r, fig.color, kind),
    ];
}
function column(x: number, top: number, w: number, h: number, color: string): Shape[] {
    const r = w * 0.36;
    const body_top = top + r * 1.2;
    return [
        make_capsule({ x, y: body_top, w: w * 0.7, h: Math.max(20, top + h - body_top), color }),
        round_head(x, top + r, r, color, "twin"),
    ];
}
function heads(name: string, cx: number, top: number, w: number, h: number): Head[] {
    if (name === "pillar") {
        const r = Math.min(w * 0.22, h * 0.16);
        return [{ x: cx, y: top + r, spread: r * 0.42 }];
    }
    if (name === "mound" || name === "sit") {
        const r = Math.min(w * 0.155, h * 0.2);
        return [{ x: cx, y: top + r, spread: r * 0.46 }];
    }
    if (name === "twin") {
        const col = w * 0.34;
        const r = col * 0.36;
        const gap = w * 0.23;
        return [
            { x: cx - gap, y: top + h * 0.16 + r, spread: r * 0.4 },
            { x: cx + gap, y: top + r, spread: r * 0.4 },
        ];
    }
    if (name === "block")
        return [{ x: cx, y: top + h * 0.4, spread: w * 0.16 }];
    if (name === "lean") {
        const r = Math.min(w * 0.16, h * 0.15);
        return [{ x: cx - w * 0.06, y: top + r, spread: r * 0.42 }];
    }
    if (name === "shoulders") {
        const r = Math.min(w * 0.145, h * 0.22);
        return [{ x: cx, y: top + r, spread: r * 0.44 }];
    }
    const r = Math.min(w / 2, h / 2);
    return [{ x: cx, y: top + r * 0.88, spread: r * 0.28 }];
}
function figure_box(name: string, rng: Rng) {
    const span = (a: number, b: number) => SQUARE * (a + rng() * (b - a));
    if (name === "pillar")
        return { w: span(0.28, 0.36), h: span(0.62, 0.74) };
    if (name === "mound")
        return { w: span(0.5, 0.64), h: span(0.38, 0.48) };
    if (name === "twin")
        return { w: span(0.48, 0.6), h: span(0.56, 0.68) };
    if (name === "block")
        return { w: span(0.44, 0.56), h: span(0.4, 0.52) };
    if (name === "lean")
        return { w: span(0.44, 0.56), h: span(0.52, 0.64) };
    if (name === "sit")
        return { w: span(0.46, 0.58), h: span(0.42, 0.52) };
    if (name === "shoulders")
        return { w: span(0.54, 0.66), h: span(0.42, 0.52) };
    return { w: span(0.38, 0.5), h: span(0.56, 0.68) };
}
function place_box(box: {
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
}, rng: Rng, slot: number) {
    const max_shift = Math.max(0, (SQUARE - box.w) / 2 - EDGE);
    const cx = SQUARE / 2 + slot * max_shift * (0.48 + rng() * 0.2);
    const min_top = EDGE;
    const max_top = Math.max(min_top, SQUARE - EDGE - box.h);
    const top = clamp(SQUARE * (0.86 + (rng() - 0.5) * 0.03) - box.h, min_top, max_top);
    return { cx, top, w: box.w, h: box.h };
}
function open_side(m: MarkDraw): 1 | -1 {
    const left = m.cx - m.w / 2 - EDGE;
    const right = SQUARE - EDGE - (m.cx + m.w / 2);
    if (Math.abs(left - right) < 20)
        return m.rng() > 0.5 ? 1 : -1;
    return right > left ? 1 : -1;
}
function field_plan(back: string, front: string, rng: Rng): FieldPlan {
    const gap = Math.abs(luminance(back) - luminance(front));
    const choices = [CREAM, INK, BLACK].filter((color) => contrasts(color, [back, front], 0.3));
    if (choices.length) {
        return { layout: calm_layout(rng, gap), ground: back, accent: front, figure: pick(rng, choices) };
    }
    const ground = luminance(back) <= luminance(front) ? back : front;
    const accent = ground === back ? front : back;
    const figure = contrasts(CREAM, [ground], 0.28) ? CREAM : INK;
    return { layout: rng() > 0.4 ? "corner" : "plain", ground, accent, figure };
}
function calm_layout(rng: Rng, gap: number): Layout {
    if (gap < 0.16)
        return pick(rng, ["plain", "corner", "band"] as const);
    if (gap < 0.28)
        return pick(rng, ["horizon", "corner", "band", "plain"] as const);
    return pick(rng, LAYOUTS);
}
function contrasts(color: string, fields: string[], min: number) {
    return fields.every((field) => field.toUpperCase() !== color.toUpperCase() && Math.abs(luminance(color) - luminance(field)) >= min);
}
function corner_opposite(slot: number, figure: string, accent: string, rng: Rng): Corner {
    const accent_matches_figure = !contrasts(figure, [accent], 0.22);
    const bottom = accent_matches_figure ? false : rng() > 0.45;
    if (slot < 0)
        return { right: true, bottom };
    if (slot > 0)
        return { right: false, bottom };
    return { right: rng() > 0.5, bottom: false };
}
function layout_fields(board: Pt[], layout: Layout, back: string, front: string, rng: Rng, corner?: Corner): Shape[] {
    if (back === front)
        front = luminance(back) > 0.5 ? INK : CREAM;
    if (layout === "plain")
        return back === CREAM ? [] : [make_full(board, back)];
    if (layout === "vertical") {
        const x = SQUARE * (0.4 + rng() * 0.2);
        return [make_field(half_plane(board, [x, SQUARE / 2], [0, 1], false), back), make_field(half_plane(board, [x, SQUARE / 2], [0, 1], true), front)];
    }
    if (layout === "diagonal") {
        const angle = rng() > 0.5 ? 0.62 : -0.62;
        const origin: Pt = [SQUARE * (0.46 + rng() * 0.08), SQUARE * (0.46 + rng() * 0.08)];
        const dir: Pt = [Math.cos(angle), Math.sin(angle)];
        return [make_field(half_plane(board, origin, dir, false), back), make_field(half_plane(board, origin, dir, true), front)];
    }
    if (layout === "corner") {
        const right = corner ? corner.right : rng() > 0.5;
        const bottom = corner ? corner.bottom : rng() > 0.5;
        const inset = 0.2;
        const origin: Pt = [SQUARE * (right ? 1 - inset : inset), SQUARE * (bottom ? 1 - inset : inset)];
        const toward_x = right ? 1 : -1;
        const toward_y = bottom ? 1 : -1;
        const dir: Pt = [toward_y, -toward_x];
        return [make_full(board, back), make_field(half_plane(board, origin, dir, true), front)];
    }
    if (layout === "band") {
        const y1 = SQUARE * (0.34 + rng() * 0.06);
        const y2 = y1 + SQUARE * (0.2 + rng() * 0.06);
        const upper = half_plane(board, [SQUARE / 2, y1], [1, 0], false);
        const lower = half_plane(board, [SQUARE / 2, y2], [1, 0], true);
        const mid = half_plane(half_plane(board, [SQUARE / 2, y1], [1, 0], true), [SQUARE / 2, y2], [1, 0], false);
        return [make_field(upper, back), make_field(lower, back), make_field(mid.length >= 3 ? mid : upper, front)];
    }
    const split = SQUARE * (0.46 + rng() * 0.12);
    const tilt = (rng() - 0.5) * 0.08;
    return [
        make_field(half_plane(board, [SQUARE / 2, split], [1, tilt], false), back),
        make_field(half_plane(board, [SQUARE / 2, split], [1, tilt], true), front),
    ];
}
function field_stroke(fields: string[]) {
    const options = [CREAM, INK, TAN, ROSE];
    let best = INK;
    let best_gap = -1;
    for (const color of options) {
        if (is_official_tricolor([...fields, color]))
            continue;
        const gap = Math.min(...fields.map((field) => Math.abs(luminance(color) - luminance(field))));
        if (gap > best_gap) {
            best_gap = gap;
            best = color;
        }
    }
    return best;
}
function figure_color(fields: string[], rng: Rng) {
    const options = [CREAM, INK, BLACK].filter((color) => contrasts(color, fields, 0.28));
    if (options.length)
        return pick(rng, options);
    const ground = fields[0] ?? CREAM;
    return luminance(ground) < 0.45 ? CREAM : INK;
}
function round_head(cx: number, cy: number, r: number, color: string, kind: string): Shape {
    return {
        id: uid(),
        role: "figure",
        d: `M ${(cx - r).toFixed(1)} ${cy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(cx + r).toFixed(1)} ${cy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(cx - r).toFixed(1)} ${cy.toFixed(1)}`,
        fill: color,
        tune: { kind, x: cx, y: cy, w: r * 2, color },
    };
}
function polygon(pts: Pt[], color: string, kind: string, x: number, y: number, w: number): Shape {
    return {
        id: uid(),
        role: "figure",
        d: `M ${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" L ")} Z`,
        fill: color,
        tune: { kind, x, y, w, color },
    };
}
function arc_pair(cx: number, cy: number, w: number, color: string): Shape[] {
    return [0, 1].map((i) => make_arc_stroke({
        x1: cx - w * (0.28 + i * 0.06),
        y1: cy - w * 0.16 + i * w * 0.28,
        cx,
        cy: cy - w * 0.34 + i * w * 0.1,
        x2: cx + w * (0.28 + i * 0.06),
        y2: cy - w * 0.16 + i * w * 0.28,
        width: 16,
        color,
    }));
}
function chevron(cx: number, cy: number, w: number, color: string): Shape[] {
    return [
        make_arc_stroke({ x1: cx - w * 0.32, y1: cy, cx, cy: cy - w * 0.2, x2: cx + w * 0.32, y2: cy, width: 16, color }),
        make_arc_stroke({ x1: cx - w * 0.26, y1: cy + w * 0.22, cx, cy: cy + w * 0.04, x2: cx + w * 0.26, y2: cy + w * 0.22, width: 16, color }),
    ];
}
function bars(cx: number, base: number, w: number, color: string, rng: Rng): Shape[] {
    return [0, 1, 2].map((i) => {
        const bh = w * (0.28 + ((i + Math.floor(rng() * 3)) % 3) * 0.14);
        const x = cx + (i - 1) * w * 0.2;
        return make_line([x, base], [x, base - bh], color, 16, "mark");
    });
}
function ring(cx: number, cy: number, r: number, color: string): Shape {
    const outer = `M ${(cx - r).toFixed(1)} ${cy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(cx + r).toFixed(1)} ${cy.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(cx - r).toFixed(1)} ${cy.toFixed(1)}`;
    const ir = r * 0.55;
    const inner = `M ${(cx - ir).toFixed(1)} ${cy.toFixed(1)} A ${ir.toFixed(1)} ${ir.toFixed(1)} 0 1 1 ${(cx + ir).toFixed(1)} ${cy.toFixed(1)} A ${ir.toFixed(1)} ${ir.toFixed(1)} 0 1 1 ${(cx - ir).toFixed(1)} ${cy.toFixed(1)}`;
    return { id: uid(), role: "mark", d: `${outer} ${inner}`, fill: color, fill_rule: "evenodd", tune: { kind: "ring", x: cx, y: cy, w: r * 2, color } };
}
function guard(shapes: Shape[]) {
    const fills = shapes.map((shape) => shape.fill ?? "").filter(Boolean);
    if (!is_official_tricolor(fills))
        return shapes.filter((shape) => shape.d);
    return shapes
        .filter((shape) => shape.d)
        .map((shape) => (shape.fill?.toUpperCase() === PLUM ? { ...shape, fill: INK, tune: shape.tune ? { ...shape.tune, color: INK } : shape.tune } : shape));
}
