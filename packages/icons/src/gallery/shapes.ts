/** 可编辑路径模板和参数重建；纯数据运算，不创建 DOM。 */
import type {Pt} from "../types/geometry";
import type {Role, Tune, Shape} from "../types/shapes";
export type {Role, Tune, Shape} from "../types/shapes";
import { board_path, board_points, poly_path } from "./geometry";
let seq = 1;
export function uid() {
    seq += 1;
    return `s${seq.toString(36)}`;
}
function f(n: number) {
    return (Math.round(n * 100) / 100).toFixed(2);
}
export function circle_path(cx: number, cy: number, r: number) {
    return `M ${f(cx - r)} ${f(cy)} A ${f(r)} ${f(r)} 0 1 0 ${f(cx + r)} ${f(cy)} A ${f(r)} ${f(r)} 0 1 0 ${f(cx - r)} ${f(cy)} Z`;
}
export function ghost_path(cx: number, top: number, w: number, h: number, scallops: number) {
    const r = Math.min(w / 2, h / 2);
    const left = cx - w / 2;
    const right = cx + w / 2;
    const head_cy = top + r;
    const bottom = top + h;
    const depth = Math.min(w * 0.16, h * 0.14);
    const waves = Math.max(2, Math.min(4, Math.round(scallops)));
    let d = `M ${f(left)} ${f(head_cy)}`;
    d += ` A ${f(r)} ${f(r)} 0 1 1 ${f(right)} ${f(head_cy)}`;
    d += ` L ${f(right)} ${f(bottom - depth)}`;
    const seg = w / waves;
    for (let i = 0; i < waves; i++) {
        const x_end = right - seg * (i + 1);
        const mid = right - seg * i - seg / 2;
        d += ` Q ${f(mid)} ${f(bottom - depth * 2.2)} ${f(x_end)} ${f(bottom)}`;
    }
    d += " Z";
    return d;
}
export function capsule_path(cx: number, top: number, w: number, h: number) {
    const r = Math.min(w / 2, h / 2);
    const left = cx - w / 2;
    const right = cx + w / 2;
    const bottom = top + h;
    const side = Math.max(0, h - w);
    let d = `M ${f(left)} ${f(top + r)}`;
    d += ` A ${f(r)} ${f(r)} 0 1 1 ${f(right)} ${f(top + r)}`;
    d += ` L ${f(right)} ${f(top + r + side)}`;
    d += ` A ${f(r)} ${f(r)} 0 1 1 ${f(left)} ${f(top + r + side)}`;
    d += " Z";
    if (bottom < top)
        return d;
    return d;
}
export function arch_path(cx: number, top: number, w: number, h: number) {
    const outer = w / 2;
    const thick = Math.max(16, w * 0.22);
    const inner = Math.max(8, outer - thick);
    const bottom = top + h;
    const head = top + outer;
    const left = cx - outer;
    const right = cx + outer;
    const i_l = cx - inner;
    const i_r = cx + inner;
    let d = `M ${f(left)} ${f(bottom)}`;
    d += ` L ${f(left)} ${f(head)}`;
    d += ` A ${f(outer)} ${f(outer)} 0 0 1 ${f(right)} ${f(head)}`;
    d += ` L ${f(right)} ${f(bottom)}`;
    d += ` L ${f(i_r)} ${f(bottom)}`;
    d += ` L ${f(i_r)} ${f(head)}`;
    d += ` A ${f(inner)} ${f(inner)} 0 0 0 ${f(i_l)} ${f(head)}`;
    d += ` L ${f(i_l)} ${f(bottom)}`;
    d += " Z";
    return d;
}
export function mound_path(cx: number, cy: number, w: number, h: number) {
    const rx = w / 2;
    const ry = h / 2;
    return `M ${f(cx - rx)} ${f(cy)} A ${f(rx)} ${f(ry)} 0 1 1 ${f(cx + rx)} ${f(cy)} A ${f(rx)} ${f(ry)} 0 1 1 ${f(cx - rx)} ${f(cy)} Z`;
}
export function mask_path(cx: number, top: number, w: number, h: number) {
    const r = Math.min(w * 0.18, 28);
    const left = cx - w / 2;
    const right = cx + w / 2;
    const bottom = top + h;
    return rounded_box(left, top, right, bottom, r);
}
function rounded_box(l: number, t: number, r: number, b: number, rad: number) {
    const rr = Math.min(rad, (r - l) / 2, (b - t) / 2);
    return [
        `M ${f(l + rr)} ${f(t)}`,
        `H ${f(r - rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(r)} ${f(t + rr)}`,
        `V ${f(b - rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(r - rr)} ${f(b)}`,
        `H ${f(l + rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(l)} ${f(b - rr)}`,
        `V ${f(t + rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(l + rr)} ${f(t)}`,
        "Z",
    ].join(" ");
}
export function shard_path(cx: number, cy: number, w: number, h: number) {
    const pts: Pt[] = [
        [cx - w * 0.42, cy + h * 0.38],
        [cx - w * 0.08, cy - h * 0.46],
        [cx + w * 0.12, cy - h * 0.12],
        [cx + w * 0.46, cy - h * 0.36],
        [cx + w * 0.18, cy + h * 0.44],
    ];
    return poly_path(pts);
}
export function hook_path(x: number, y: number, len: number, curl: number) {
    const y2 = y + len;
    const x2 = x + curl;
    return `M ${f(x)} ${f(y)} C ${f(x)} ${f(y + len * 0.58)} ${f(x + curl * 0.08)} ${f(y2)} ${f(x2)} ${f(y2 - Math.min(16, Math.abs(len) * 0.06))}`;
}
export function make_field(points: Pt[], color: string, id = uid()): Shape {
    return {
        id,
        role: "field",
        d: poly_path(points),
        fill: color,
        tune: { kind: "field", color },
    };
}
export function make_full(points: Pt[], color: string, id = uid()): Shape {
    return {
        id,
        role: "field",
        d: poly_path(points),
        fill: color,
        tune: { kind: "full", color },
    };
}
export function make_ghost(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 底部波瓣数。 */
    scallops: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: ghost_path(o.x, o.y, o.w, o.h, o.scallops),
        fill: o.color,
        tune: { kind: "ghost", x: o.x, y: o.y, w: o.w, h: o.h, scallops: o.scallops, color: o.color },
    };
}
export function make_capsule(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: capsule_path(o.x, o.y, o.w, o.h),
        fill: o.color,
        tune: { kind: "pillar", x: o.x, y: o.y, w: o.w, h: o.h, color: o.color },
    };
}
export function make_arch(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: arch_path(o.x, o.y, o.w, o.h),
        fill: o.color,
        tune: { kind: "arch", x: o.x, y: o.y, w: o.w, h: o.h, color: o.color },
    };
}
export function make_mound(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: mound_path(o.x, o.y, o.w, o.h),
        fill: o.color,
        tune: { kind: "mound", x: o.x, y: o.y, w: o.w, h: o.h, color: o.color },
    };
}
export function make_mask(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: mask_path(o.x, o.y, o.w, o.h),
        fill: o.color,
        tune: { kind: "mask", x: o.x, y: o.y, w: o.w, h: o.h, color: o.color },
    };
}
export function make_shard(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 图形宽度，使用画布单位。 */
    w: number;
    /** 图形高度，使用画布单位。 */
    h: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "figure",
        d: shard_path(o.x, o.y, o.w, o.h),
        fill: o.color,
        tune: { kind: "shard", x: o.x, y: o.y, w: o.w, h: o.h, color: o.color },
    };
}
export function make_eye(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 圆或圆角半径。 */
    r: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "eye",
        d: circle_path(o.x, o.y, o.r),
        fill: o.color,
        tune: { kind: "eye", x: o.x, y: o.y, r: o.r, color: o.color },
    };
}
export function make_hook(o: {
    /** 参考点横坐标。 */
    x: number;
    /** 参考点纵坐标。 */
    y: number;
    /** 钩形主体长度。 */
    len: number;
    /** 钩形弯曲幅度。 */
    curl: number;
    /** 线条宽度，使用画布单位。 */
    width: number;
    /** 图形颜色。 */
    color: string;
}, id = uid()): Shape {
    return {
        id,
        role: "hook",
        d: hook_path(o.x, o.y, o.len, o.curl),
        stroke: o.color,
        stroke_width: o.width,
        cap: "round",
        tune: { kind: "hook", x: o.x, y: o.y, len: o.len, curl: o.curl, width: o.width, color: o.color },
    };
}
export function make_arc_stroke(o: {
    /** 路径起点横坐标。 */
    x1: number;
    /** 路径起点纵坐标。 */
    y1: number;
    /** 中心或控制点横坐标。 */
    cx: number;
    /** 中心或控制点纵坐标。 */
    cy: number;
    /** 路径终点横坐标。 */
    x2: number;
    /** 路径终点纵坐标。 */
    y2: number;
    /** 线条宽度，使用画布单位。 */
    width: number;
    /** 图形颜色。 */
    color: string;
    /** 图形语义职责，用于选择局部编辑的层。 */
    role?: Role;
}, id = uid()): Shape {
    const d = `M ${f(o.x1)} ${f(o.y1)} Q ${f(o.cx)} ${f(o.cy)} ${f(o.x2)} ${f(o.y2)}`;
    return {
        id,
        role: o.role ?? "arc",
        d,
        stroke: o.color,
        stroke_width: o.width,
        cap: "round",
        tune: {
            kind: "arc",
            x1: o.x1,
            y1: o.y1,
            cx: o.cx,
            cy: o.cy,
            x2: o.x2,
            y2: o.y2,
            width: o.width,
            color: o.color,
        },
    };
}
export function make_line(a: Pt, b: Pt, color: string, width: number, role: Role = "user", id = uid()): Shape {
    return {
        id,
        role,
        d: `M ${f(a[0])} ${f(a[1])} L ${f(b[0])} ${f(b[1])}`,
        stroke: color,
        stroke_width: width,
        cap: "round",
        tune: { kind: "line", x1: a[0], y1: a[1], x2: b[0], y2: b[1], width, color },
    };
}
export function brush_path(points: Pt[]) {
    const kept: Pt[] = [];
    for (const point of points) {
        const prev = kept[kept.length - 1];
        if (!prev || Math.hypot(point[0] - prev[0], point[1] - prev[1]) >= 2.4)
            kept.push(point);
    }
    const end = points[points.length - 1];
    const last = kept[kept.length - 1];
    if (end && last && (end[0] !== last[0] || end[1] !== last[1]))
        kept.push(end);
    if (kept.length === 0)
        return "";
    if (kept.length === 1)
        return `M ${f(kept[0][0])} ${f(kept[0][1])} l 0.2 0.2`;
    let d = `M ${f(kept[0][0])} ${f(kept[0][1])}`;
    if (kept.length === 2)
        return `${d} L ${f(kept[1][0])} ${f(kept[1][1])}`;
    for (let i = 1; i < kept.length - 1; i++) {
        const mx = (kept[i][0] + kept[i + 1][0]) / 2;
        const my = (kept[i][1] + kept[i + 1][1]) / 2;
        d += ` Q ${f(kept[i][0])} ${f(kept[i][1])} ${f(mx)} ${f(my)}`;
    }
    const tail = kept[kept.length - 1];
    return `${d} L ${f(tail[0])} ${f(tail[1])}`;
}
export function make_brush(d: string, color: string, width: number, id = uid()): Shape {
    return { id, role: "user", d, stroke: color, stroke_width: width, cap: "round", tune: { kind: "brush", color, width } };
}
export function make_drawn_poly(points: Pt[], color: string, id = uid()): Shape {
    return {
        id,
        role: "user",
        d: poly_path(points),
        fill: color,
        tune: { kind: "poly", color },
    };
}
export function retune(shape: Shape, patch: Partial<Tune>): Shape {
    if (!shape.tune)
        return shape;
    const tune: Tune = { ...shape.tune, ...patch };
    const color = tune.color ?? shape.fill ?? shape.stroke ?? "#1B1B18";
    const id = shape.id;
    switch (tune.kind) {
        case "ghost":
            return make_ghost({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, scallops: tune.scallops ?? 2, color }, id);
        case "pillar":
            return make_capsule({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, color }, id);
        case "arch":
            return make_arch({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, color }, id);
        case "mound":
            return make_mound({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, color }, id);
        case "mask":
            return make_mask({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, color }, id);
        case "shard":
            return make_shard({ x: tune.x ?? 0, y: tune.y ?? 0, w: tune.w ?? 40, h: tune.h ?? 40, color }, id);
        case "eye":
            return make_eye({ x: tune.x ?? 0, y: tune.y ?? 0, r: tune.r ?? 6, color }, id);
        case "hook":
            return make_hook({
                x: tune.x ?? 0,
                y: tune.y ?? 0,
                len: tune.len ?? 80,
                curl: tune.curl ?? 24,
                width: tune.width ?? 14,
                color,
            }, id);
        case "arc":
            return make_arc_stroke({
                x1: tune.x1 ?? 0,
                y1: tune.y1 ?? 0,
                cx: tune.cx ?? 0,
                cy: tune.cy ?? 0,
                x2: tune.x2 ?? 0,
                y2: tune.y2 ?? 0,
                width: tune.width ?? 16,
                color,
                role: shape.role,
            }, id);
        case "line":
            return make_line([tune.x1 ?? 0, tune.y1 ?? 0], [tune.x2 ?? 0, tune.y2 ?? 0], color, tune.width ?? 16, shape.role, id);
        default:
            return { ...shape, fill: shape.fill ? color : shape.fill, stroke: shape.stroke ? color : shape.stroke, tune };
    }
}
export function recolor(shape: Shape, color: string): Shape {
    if (shape.stroke && !shape.fill) {
        return retune({ ...shape, stroke: color }, { color });
    }
    return retune({ ...shape, fill: color }, { color });
}
export { board_points, poly_path };
