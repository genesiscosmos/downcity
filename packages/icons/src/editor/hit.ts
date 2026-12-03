/** 浏览器 Path2D 命中检测，仅交互时创建离屏 Canvas。 */
import {board_path} from "../gallery/geometry";
import type {Shape} from "../types/shapes";
import type {Mode,Pt} from "../types/geometry";
let hit_ctx: CanvasRenderingContext2D | null = null;
function hit_context() {
    if (hit_ctx)
        return hit_ctx;
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 4;
    hit_ctx = canvas.getContext("2d");
    return hit_ctx;
}
export function hit_shape(shape: Shape, p: Pt) {
    const ctx = hit_context();
    if (!ctx)
        return false;
    const path = new Path2D(shape.d);
    if (shape.fill && shape.fill !== "none" && ctx.isPointInPath(path, p[0], p[1], shape.fill_rule ?? "nonzero"))
        return true;
    if (shape.stroke && shape.stroke_width) {
        ctx.lineWidth = shape.stroke_width + 8;
        ctx.lineCap = shape.cap ?? "round";
        ctx.lineJoin = "round";
        if (ctx.isPointInStroke(path, p[0], p[1]))
            return true;
    }
    return false;
}
export function hit_board(mode: Mode, p: Pt) {
    const ctx = hit_context();
    if (!ctx)
        return false;
    return ctx.isPointInPath(new Path2D(board_path(mode)), p[0], p[1]);
}
export function top_hit(shapes: Shape[], p: Pt): Shape | null {
    for (let i = shapes.length - 1; i >= 0; i--) {
        if (hit_shape(shapes[i], p))
            return shapes[i];
    }
    return null;
}
