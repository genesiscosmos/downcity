/** 无时钟的运动求值：先归一化各轨道时间，再求贝塞尔；不包含任意 SVG morph。 */
import type { CubicBezier, IconMotionFrame, MotionSpec } from "../types/motion";
import type { IconPart } from "../types/definition";
import { icon_tokens } from "./design_tokens";
const parts: readonly IconPart[] = ["back", "content", "front", "detail"];
/** 设计语言的唯一交互节奏；仅业务运行环采用独立的线性周期。 */
export const default_motion: MotionSpec = Object.freeze({ duration: icon_tokens.motion.interaction_duration, cubic_bezier: icon_tokens.motion.curve, amplitude: 1, tracks: Object.freeze({}) });
function validate_curve(curve: CubicBezier): void {
  if (!Array.isArray(curve) || curve.length !== 4 || Array.from(curve).some((value) => !Number.isFinite(value) || value < 0 || value > 1)) throw new TypeError("贝塞尔控制点必须为四个 0–1 有限数");
}
export function validate_motion(spec: MotionSpec): void {
  if (!spec || !Number.isFinite(spec.duration) || spec.duration < 80 || spec.duration > 2000) throw new TypeError("单程时长必须在 80–2000ms 之间");
  validate_curve(spec.cubic_bezier);
  if (!Number.isFinite(spec.amplitude) || spec.amplitude < 0 || spec.amplitude > 1.5) throw new TypeError("力度必须在 0–1.5 之间");
  if (!spec.tracks || typeof spec.tracks !== "object" || Array.isArray(spec.tracks)) throw new TypeError("无效部件轨道");
  for (const [part, track] of Object.entries(spec.tracks)) {
    if (!parts.includes(part as IconPart) || !track || !Number.isFinite(track.start) || !Number.isFinite(track.end) || track.start < 0 || track.end > 1 || track.start >= track.end) throw new TypeError("轨道必须为已知部件且 0 ≤ start < end ≤ 1");
  }
}
function unit_time(time: number): number {
  if (!Number.isFinite(time)) throw new TypeError("时间必须为有限数");
  return Math.max(0, Math.min(1, time));
}
/** 反解 x(t) 而非直接把时间代入参数 t；二分法对竖直切线也稳定。 */
export function cubic_bezier_progress(time: number, curve: CubicBezier): number {
  validate_curve(curve);
  const x = unit_time(time);
  if (x === 0 || x === 1) return x;
  const sample = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2;
    if (sample(middle, curve[0], curve[2]) < x) low = middle;
    else high = middle;
  }
  return sample((low + high) / 2, curve[1], curve[3]);
}
export function evaluate_motion(spec: MotionSpec, time: number): IconMotionFrame {
  validate_motion(spec);
  const linear = unit_time(time);
  const track_time = (part: IconPart) => {
    const track = spec.tracks[part];
    return unit_time(track ? (linear - track.start) / (track.end - track.start) : linear);
  };
  const times = { back: track_time("back"), content: track_time("content"), front: track_time("front"), detail: track_time("detail") };
  const track_progress = (part: IconPart) => cubic_bezier_progress(times[part], spec.cubic_bezier);
  return { times, curve: spec.cubic_bezier, progress: cubic_bezier_progress(linear, spec.cubic_bezier), amplitude: spec.amplitude, parts: { back: track_progress("back"), content: track_progress("content"), front: track_progress("front"), detail: track_progress("detail") } };
}
