/** 规则式语句生成与局部编辑，独立于种子选择 API，不调用远程模型。 */
import type {Shape} from "../types/shapes";
import type {Mode, Pt} from "../types/geometry";
import type {Rng, Spec} from "../types/generate";
export type {Spec} from "../types/generate";
import { CREAM, GRAY, INK, PLUM, ROSE, TAN, is_official_tricolor, luminance, } from "../gallery/colors";
import { gallery_for } from "../gallery/gallery";
import { AVATAR, ICON, board_points, half_plane, } from "../gallery/geometry";
import { make_field, make_full, make_line, uid } from "../gallery/shapes";
import {transform_foreground} from "./transform";
function hash(str: string) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function clamp(n: number, a: number, b: number) {
    return Math.max(a, Math.min(b, n));
}
function rng_from(seed: number): Rng {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(1664525, s) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}
export function parse_prompt(prompt: string): Spec {
    const compact = prompt.trim().toLowerCase().replace(/\s+/g, "");
    const spec: Spec = {
        raw: prompt,
        relative: /再|更|一些|一点|稍微/.test(compact),
        hook: /钩|弯钩|签名|hook/.test(compact),
        arc: /弧|回声|记忆|echo|arc/.test(compact),
        down: /低|往下|下移/.test(compact),
        up: /高|往上|上移/.test(compact),
        narrow: /窄|瘦|细一些|再窄/.test(compact),
        wide: /宽一些|再宽|变宽|更宽/.test(compact),
        big: /更大|大一些|大一点|放大|再大|变大/.test(compact),
        small: /更小|小一些|小一点|缩小|再小|变小/.test(compact),
        colors: [],
    };
    if (/船|舟|港/.test(compact))
        spec.subject = "boat";
    else if (/钥匙|钥/.test(compact))
        spec.subject = "key";
    else if (/雨/.test(compact))
        spec.subject = "rain";
    else if (/灯/.test(compact))
        spec.subject = "lamp";
    if (/两|二道|双弧|两道/.test(compact))
        spec.count = 2;
    if (/三道|三条|三弧/.test(compact))
        spec.count = 3;
    if (/记忆/.test(compact)) {
        spec.arc = true;
        spec.count = spec.count ?? 2;
    }
    if (/斜|对角|斜切/.test(compact))
        spec.layout = "diagonal";
    else if (/竖分|左右分|竖切/.test(compact))
        spec.layout = "vertical";
    else if (/横|地平|地面/.test(compact))
        spec.layout = "horizon";
    else if (/一角|角落/.test(compact))
        spec.layout = "corner";
    else if (/色带|条带/.test(compact))
        spec.layout = "band";
    if (/拱门|门洞|拱/.test(compact))
        spec.figure = "arch";
    else if (/柱|碑/.test(compact))
        spec.figure = "pillar";
    else if (/孪生|一对|双人|两个/.test(compact))
        spec.figure = "twin";
    else if (/丘|土墩/.test(compact))
        spec.figure = "mound";
    else if (/面具|匾/.test(compact))
        spec.figure = "mask";
    else if (/折面|尖角|碎块/.test(compact))
        spec.figure = "shard";
    else if (/鬼|居住者|人影/.test(compact))
        spec.figure = "ghost";
    if (/无眼|没有眼|别画眼|不要眼/.test(compact))
        spec.eyes = 0;
    else if (/单眼|一只眼|一眼/.test(compact))
        spec.eyes = 1;
    else if (/眼睛|双眼|两眼/.test(compact))
        spec.eyes = 2;
    const words: [
        RegExp,
        string
    ][] = [
        [/玫瑰|砖红|赤陶|粉赭/, ROSE],
        [/金色|铜|驼色|暖黄/, TAN],
        [/紫色|梅色|褐色/, PLUM],
        [/灰色/, GRAY],
        [/奶油|乳白|米色/, CREAM],
        [/墨色|黑色|纯黑/, INK],
    ];
    // Also accept the short forms when they aren't already matched.
    const shorts: [
        RegExp,
        string
    ][] = [
        [/金/, TAN],
        [/紫/, PLUM],
        [/灰/, GRAY],
        [/黑/, INK],
        [/墨/, INK],
    ];
    const found: {
        /** 构图使用的 i 参数。 */
        i: number;
        /** 构图使用的 c 参数。 */
        c: string;
    }[] = [];
    const used = new Set<string>();
    for (const [re, c] of [...words, ...shorts]) {
        if (used.has(c) && found.some((f) => f.c === c))
            continue;
        const m = compact.match(re);
        if (m && m.index != null && !found.some((f) => f.c === c)) {
            found.push({ i: m.index, c });
            used.add(c);
        }
    }
    found.sort((a, b) => a.i - b.i);
    spec.colors = [];
    for (const item of found) {
        if (!spec.colors.includes(item.c))
            spec.colors.push(item.c);
    }
    if (is_official_tricolor(spec.colors))
        spec.colors[2] = INK;
    return spec;
}
export function random_scene(mode: Mode, seed = ""): Shape[] {
    return gallery_for(mode).generate(seed);
}
export function scene_from_prompt(prompt: string, mode: Mode, current: Shape[], salt: number): Shape[] {
    const spec = parse_prompt(prompt);
    if (spec.subject)
        return motif_scene(spec, mode, salt);
    if (current.length && spec.relative && (spec.down || spec.up || spec.big || spec.small || spec.narrow || spec.wide)) {
        const revised = revise(current, spec);
        return revised ?? current;
    }
    return gallery_for(mode).generate(prompt);
}
function revise(shapes: Shape[], spec: Spec): Shape[] | null {
    let next = shapes.slice();
    let changed = false;
    if (spec.down || spec.up || spec.big || spec.small || spec.narrow || spec.wide) {
        next = transform_foreground(next, spec);
        changed = next.some((shape, index) => shape !== shapes[index]);
    }
    if (spec.colors.length) {
        let field_index = 0;
        next = next.map((s) => {
            if (s.role !== "field")
                return s;
            const c = spec.colors[Math.min(field_index, spec.colors.length - 1)];
            field_index += 1;
            if (!c || c === s.fill)
                return s;
            changed = true;
            return { ...s, fill: c, tune: s.tune ? { ...s.tune, color: c } : s.tune };
        });
    }
    return changed ? guard(next) : null;
}
function guard(shapes: Shape[]) {
    const fills = shapes.filter((s) => s.role === "field").map((s) => s.fill ?? "");
    if (!is_official_tricolor(fills))
        return shapes;
    return shapes.map((s) => {
        if (s.role === "field" && s.fill?.toUpperCase() === PLUM) {
            return { ...s, fill: INK, tune: s.tune ? { ...s.tune, color: INK } : s.tune };
        }
        return s;
    });
}
function motif_scene(spec: Spec, mode: Mode, salt: number): Shape[] {
    const rng = rng_from(hash(`${mode}|${spec.raw}|${salt}|motif`));
    const subject = spec.subject ?? "boat";
    if (mode === "icon")
        return icon_motif(subject, rng, salt);
    const pair = spec.colors.length >= 2 ? [spec.colors[0], spec.colors[1]] : salt % 2 === 0 ? [ROSE, INK] : [INK, TAN];
    if (is_official_tricolor(pair))
        pair[1] = INK;
    const board = board_points("avatar");
    const horizon = AVATAR.h * (0.56 + (salt % 3) * 0.035);
    const tilt = (salt % 2 === 0 ? 1 : -1) * 0.04;
    const fields = [
        make_field(half_plane(board, [AVATAR.w / 2, horizon], [1, tilt], false), pair[0]),
        make_field(half_plane(board, [AVATAR.w / 2, horizon], [1, tilt], true), pair[1]),
    ];
    const ink = subject_ink(pair);
    const accent = subject_ink([subject === "boat" ? pair[0] : pair[1], ink]);
    const placed = motif_frame(subject, salt, horizon);
    return guard([...fields, ...draw_motif(subject, placed.cx, placed.cy, placed.s, ink, accent, salt % 2 === 1, rng)]);
}
function icon_motif(subject: NonNullable<Spec["subject"]>, rng: Rng, salt: number): Shape[] {
    const board = board_points("icon");
    const back = salt % 2 === 0 ? INK : ROSE;
    const filled = salt % 3 !== 0;
    const fields = filled ? [make_full(board, back)] : [];
    const ground = filled ? back : CREAM;
    const ink = subject_ink([ground]);
    const accent = subject_ink([ground, ink]);
    const placed = motif_frame(subject, salt, ICON.h * 0.58);
    const cy = subject === "boat" ? ICON.h * 0.58 : placed.cy;
    return guard([...fields, ...draw_motif(subject, placed.cx, cy, placed.s * 1.12, ink, accent, salt % 2 === 1, rng)]);
}
function motif_frame(subject: NonNullable<Spec["subject"]>, salt: number, horizon: number) {
    const size = AVATAR.w;
    const nudge = ((salt % 3) - 1) * size * 0.035;
    if (subject === "boat") {
        const s = size * (0.28 + (salt % 3) * 0.03);
        return { cx: size * 0.5 + nudge, cy: horizon, s };
    }
    if (subject === "key") {
        const s = size * (0.3 + (salt % 3) * 0.02);
        return { cx: size * 0.46 + nudge * 0.4, cy: size * 0.5, s };
    }
    if (subject === "rain") {
        return { cx: size * 0.5, cy: size * 0.46, s: size * (0.34 + (salt % 3) * 0.02) };
    }
    const s = size * (0.26 + (salt % 3) * 0.025);
    return { cx: size * 0.5 + nudge * 0.3, cy: size * 0.4, s };
}
function subject_ink(fields: string[]) {
    const options = [CREAM, INK, PLUM, TAN, ROSE];
    let best = CREAM;
    let best_score = -1;
    for (const color of options) {
        const score = Math.min(...fields.map((field) => Math.abs(luminance(color) - luminance(field))));
        if (score > best_score) {
            best_score = score;
            best = color;
        }
    }
    return best;
}
function draw_motif(subject: NonNullable<Spec["subject"]>, cx: number, cy: number, s: number, color: string, accent: string, flip: boolean, rng: Rng): Shape[] {
    const x = (n: number) => (flip ? cx - (n - cx) : n);
    if (subject === "boat") {
        const hull: Pt[] = [
            [x(cx - s), cy],
            [x(cx + s * 0.92), cy],
            [x(cx + s * 0.58), cy + s * 0.32],
            [x(cx - s * 0.66), cy + s * 0.32],
        ];
        const sail: Pt[] = [
            [x(cx - s * 0.02), cy - s * 0.92],
            [x(cx + s * 0.5), cy - s * 0.04],
            [x(cx - s * 0.02), cy - s * 0.04],
        ];
        const sail_color = accent === color ? TAN : accent;
        return [
            poly(hull, color, "boat", cx, cy),
            poly(sail, sail_color, "sail", cx, cy),
            make_line([x(cx - s * 0.02), cy - s * 0.96], [x(cx - s * 0.02), cy + s * 0.04], sail_color, 8, "mark"),
        ];
    }
    if (subject === "key") {
        const hx = x(cx - s * 0.28);
        const hy = cy - s * 0.02;
        const hr = s * 0.32;
        const head = `M ${(hx - hr).toFixed(1)} ${hy.toFixed(1)} A ${hr.toFixed(1)} ${hr.toFixed(1)} 0 1 0 ${(hx + hr).toFixed(1)} ${hy.toFixed(1)} A ${hr.toFixed(1)} ${hr.toFixed(1)} 0 1 0 ${(hx - hr).toFixed(1)} ${hy.toFixed(1)}`;
        const hole_r = hr * 0.42;
        const hole = `M ${(hx - hole_r).toFixed(1)} ${hy.toFixed(1)} A ${hole_r.toFixed(1)} ${hole_r.toFixed(1)} 0 1 1 ${(hx + hole_r).toFixed(1)} ${hy.toFixed(1)} A ${hole_r.toFixed(1)} ${hole_r.toFixed(1)} 0 1 1 ${(hx - hole_r).toFixed(1)} ${hy.toFixed(1)}`;
        return [
            { id: uid(), role: "figure", d: `${head} ${hole}`, fill: color, fill_rule: "evenodd", tune: { kind: "key", x: cx, y: cy, color } },
            poly([
                [x(cx - s * 0.02), cy - s * 0.1],
                [x(cx + s * 0.72), cy - s * 0.1],
                [x(cx + s * 0.72), cy + s * 0.08],
                [x(cx - s * 0.02), cy + s * 0.08],
            ], color, "key", cx, cy),
            poly([
                [x(cx + s * 0.42), cy + s * 0.08],
                [x(cx + s * 0.56), cy + s * 0.08],
                [x(cx + s * 0.56), cy + s * 0.28],
                [x(cx + s * 0.42), cy + s * 0.28],
            ], color, "key", cx, cy),
        ];
    }
    if (subject === "rain") {
        const drops: Shape[] = [];
        const count = 7;
        for (let i = 0; i < count; i++) {
            const px = cx - s + (i * s * 2) / (count - 1);
            const py = cy - s * 0.45 + (i % 3) * s * 0.22;
            drops.push(make_line([px, py], [px - s * 0.05, py + s * 0.48], color, 8, "mark"));
        }
        return drops;
    }
    const shade: Pt[] = [
        [cx - s * 0.7, cy],
        [cx + s * 0.7, cy],
        [cx + s * 0.36, cy + s * 0.42],
        [cx - s * 0.36, cy + s * 0.42],
    ];
    void rng;
    return [poly(shade, color, "lamp", cx, cy), make_line([cx, cy + s * 0.42], [cx, cy + s * 1.15], accent, 8, "mark")];
}
function poly(pts: Pt[], color: string, kind: string, x: number, y: number): Shape {
    return {
        id: uid(),
        role: "figure",
        d: `M ${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" L ")} Z`,
        fill: color,
        tune: { kind, x, y, color },
    };
}
