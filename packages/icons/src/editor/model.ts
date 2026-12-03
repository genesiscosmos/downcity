/**
 * 画布的不可变状态变换：每个画布独立持有场景与 40 次撤销历史。
 * 拖动仅更新临时图形；抬起时整次手势原子提交，取消时不修改已提交场景。
 * 命中检测由调用方传入，生成和编辑状态可在无 DOM 环境使用。
 */
import type {EditorState, Gesture, HitTest, Tool} from "../types/editor";
import type {Mode, Pt} from "../types/geometry";
import type {Shape} from "../types/shapes";
import {board_points, half_plane} from "../gallery/geometry";
import {brush_path, make_brush, make_line, make_arc_stroke, make_drawn_poly, make_full, recolor} from "../gallery/shapes";

export function create_editor_state(mode: Mode = "avatar", shapes: Shape[] = []): EditorState {
  return {mode, shapes: structuredClone(shapes), history: [], gesture: null, draft: null};
}
export function commit_scene(state: EditorState, shapes: Shape[]): EditorState {
  return {...state, shapes: structuredClone(shapes), history: [...state.history, state.shapes].slice(-40), gesture: null, draft: null};
}
export function undo_scene(state: EditorState): EditorState {
  const previous = state.history.at(-1);
  return previous ? {...state, shapes: previous, history: state.history.slice(0, -1), gesture: null, draft: null} : cancel_gesture(state);
}
export function cancel_gesture(state: EditorState): EditorState {
  return {...state, gesture: null, draft: null};
}
export function visible_shapes(state: EditorState): Shape[] {
  const erased = state.gesture?.erased ?? [];
  const shown = state.shapes.filter(shape => !erased.includes(shape.id));
  return state.draft ? [...shown, state.draft] : shown;
}
export function begin_gesture(state: EditorState, tool: Tool, point: Pt, color: string, weight: number, hit_test: HitTest): EditorState {
  const next = {...state, draft: null, gesture: {tool, color, weight, points: [point], erased: []} as Gesture};
  return tool === "erase" ? erase_at(next, point, hit_test) : next;
}
export function move_gesture(state: EditorState, point: Pt, hit_test: HitTest): EditorState {
  if (!state.gesture) return state;
  // pointerup 可能再次提供最后位置，重复采样不能在同一点多擦除一层。
  const previous = state.gesture.points.at(-1)!;
  if (previous[0] === point[0] && previous[1] === point[1]) return state;
  const gesture = {...state.gesture, points: [...state.gesture.points, point]};
  const next = {...state, gesture};
  if (gesture.tool === "erase") return erase_at(next, point, hit_test);
  return {...next, draft: draw_gesture(state.mode, gesture, "draft")};
}
export function end_gesture(state: EditorState, hit_test: HitTest): EditorState {
  const gesture = state.gesture;
  if (!gesture) return state;
  if (gesture.tool === "erase") {
    return gesture.erased.length ? commit_scene(state, state.shapes.filter(shape => !gesture.erased.includes(shape.id))) : cancel_gesture(state);
  }
  const start = gesture.points[0], end = gesture.points.at(-1)!;
  if (gesture.tool === "fill" && distance(start, end) < 12) {
    const hit = hit_test(state.shapes, start) ?? state.shapes.find(shape => shape.tune?.kind === "full");
    const shapes = hit ? state.shapes.map(shape => shape.id === hit.id ? recolor(shape, gesture.color) : shape) : [make_full(board_points(state.mode), gesture.color), ...state.shapes];
    return commit_scene(state, shapes);
  }
  const shape = draw_gesture(state.mode, gesture);
  return shape ? commit_scene(state, [...state.shapes, shape]) : cancel_gesture(state);
}
function erase_at(state: EditorState, point: Pt, hit_test: HitTest): EditorState {
  const gesture = state.gesture!;
  const hit = hit_test(state.shapes.filter(shape => !gesture.erased.includes(shape.id)), point);
  return hit ? {...state, gesture: {...gesture, erased: [...gesture.erased, hit.id]}} : state;
}
function draw_gesture(mode: Mode, gesture: Gesture, id?: string): Shape | null {
  const {points, tool, color, weight} = gesture;
  const start = points[0], end = points.at(-1)!;
  const moved = distance(start, end);
  if (tool === "brush") {
    const travel = points.reduce((sum, point, index) => sum + (index ? distance(points[index - 1], point) : 0), 0);
    const path = brush_path(points);
    return path && travel > 3 ? make_brush(path, color, weight, id) : null;
  }
  if (tool === "line") return moved > 6 ? make_line(start, end, color, weight, "user", id) : null;
  if (tool === "arc" && moved > 8) {
    const control = arc_control(start, end, points);
    return make_arc_stroke({x1: start[0], y1: start[1], cx: control[0], cy: control[1], x2: end[0], y2: end[1], width: weight, color, role: "user"}, id);
  }
  if (tool === "fill" && moved >= 12) {
    const polygon = half_plane(board_points(mode), start, [end[0] - start[0], end[1] - start[1]]);
    return polygon.length >= 3 ? make_drawn_poly(polygon, color, id) : null;
  }
  return null;
}
function distance(a: Pt, b: Pt): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
function arc_control(a: Pt, b: Pt, points: Pt[]): Pt {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy) || 1;
  let maximum = 0;
  for (const point of points) {
    const distance = (dx * (point[1] - a[1]) - dy * (point[0] - a[0])) / length;
    if (Math.abs(distance) > Math.abs(maximum)) maximum = distance;
  }
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return Math.abs(maximum) < 10 ? [mid[0], mid[1] - length * 0.55] : [mid[0] - dy / length * 2 * maximum, mid[1] + dx / length * 2 * maximum];
}
