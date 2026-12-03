/** 圆角方形画布与多边形裁切；独立于功能图标的 24 网格。 */
import type {Pt, Mode} from "../types/geometry";
export type {Pt, Mode} from "../types/geometry";
/** One artboard for avatars and icons: a lightly rounded square. */
export const BOARD = { w: 422, h: 422 };
export const BOARD_RADIUS = 14;
export const AVATAR = BOARD;
export const ICON = BOARD;
export const ICON_RADIUS = BOARD_RADIUS;
export function board_size(mode: Mode) {
    return mode === "icon" ? ICON : AVATAR;
}
function f(n: number) {
    return (Math.round(n * 100) / 100).toFixed(2);
}
export function rounded_rect_path(w: number, h: number, r: number, inset = 0) {
    const x = inset;
    const y = inset;
    const rw = w - inset * 2;
    const rh = h - inset * 2;
    const rr = Math.min(r, rw / 2 - 0.5, rh / 2 - 0.5);
    return [
        `M ${f(x + rr)} ${f(y)}`,
        `H ${f(x + rw - rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(x + rw)} ${f(y + rr)}`,
        `V ${f(y + rh - rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(x + rw - rr)} ${f(y + rh)}`,
        `H ${f(x + rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(x)} ${f(y + rh - rr)}`,
        `V ${f(y + rr)}`,
        `A ${f(rr)} ${f(rr)} 0 0 1 ${f(x + rr)} ${f(y)}`,
        "Z",
    ].join(" ");
}
export const square_path = rounded_rect_path(BOARD.w, BOARD.h, BOARD_RADIUS, 1.5);
export function board_path(mode: Mode) {
    return mode === "icon" || mode === "avatar" ? square_path : square_path;
}
/** Sharp square. The rounded stroke is chrome; fields are composed to these edges. */
export function board_points(mode: Mode): Pt[] {
    const { w, h } = mode === "icon" ? ICON : AVATAR;
    return [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
    ];
}
function cross(a: Pt, b: Pt, p: Pt) {
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}
function intersection(s: Pt, e: Pt, a: Pt, b: Pt): Pt {
    const dx = e[0] - s[0];
    const dy = e[1] - s[1];
    const den = dx * (b[1] - a[1]) - dy * (b[0] - a[0]);
    if (Math.abs(den) < 1e-8)
        return e;
    const t = ((a[0] - s[0]) * (b[1] - a[1]) - (a[1] - s[1]) * (b[0] - a[0])) / den;
    return [s[0] + dx * t, s[1] + dy * t];
}
/** Sutherland–Hodgman. Clip polygon is clockwise in screen space (y down). */
export function clip_polygon(subject: Pt[], clip: Pt[]): Pt[] {
    let output = subject.filter((p, i, arr) => i === 0 || p[0] !== arr[i - 1][0] || p[1] !== arr[i - 1][1]);
    if (output.length > 1) {
        const a = output[0];
        const b = output[output.length - 1];
        if (a[0] === b[0] && a[1] === b[1])
            output = output.slice(0, -1);
    }
    for (let i = 0; i < clip.length; i++) {
        const a = clip[i];
        const b = clip[(i + 1) % clip.length];
        const input = output;
        output = [];
        if (input.length === 0)
            break;
        for (let j = 0; j < input.length; j++) {
            const s = input[j];
            const e = input[(j + 1) % input.length];
            const ein = cross(a, b, e) >= -0.01;
            const sin = cross(a, b, s) >= -0.01;
            if (ein) {
                if (!sin)
                    output.push(intersection(s, e, a, b));
                output.push(e);
            }
            else if (sin) {
                output.push(intersection(s, e, a, b));
            }
        }
    }
    return output;
}
export function poly_path(pts: Pt[]) {
    if (pts.length === 0)
        return "";
    return `M ${pts.map((p) => `${f(p[0])} ${f(p[1])}`).join(" L ")} Z`;
}
/** Keep the side of the directed line where cross(dir, point) is positive. */
export function half_plane(board: Pt[], origin: Pt, dir: Pt, keep_positive = true): Pt[] {
    const len = Math.hypot(dir[0], dir[1]) || 1;
    const dx = dir[0] / len;
    const dy = dir[1] / len;
    const nx = keep_positive ? -dy : dy;
    const ny = keep_positive ? dx : -dx;
    const reach = 8000;
    const a: Pt = [origin[0] - dx * reach, origin[1] - dy * reach];
    const b: Pt = [origin[0] + dx * reach, origin[1] + dy * reach];
    const quad: Pt[] = [
        a,
        b,
        [b[0] + nx * reach, b[1] + ny * reach],
        [a[0] + nx * reach, a[1] + ny * reach],
    ];
    return clip_polygon(quad, board);
}
