/** 「交到手里的事，都有回应」的共同动作语法；安全时间曲线与有界几何余韵分离。 */
import { cubic_bezier_progress } from "./motion";
import { icon_tokens } from "./design_tokens";
import type { CubicBezier } from "../types/motion";
/** 阶段均归一化到0–1；不放宽公开MotionSpec的合法边界。 */
function phase(time: number, start: number, end: number, curve: CubicBezier): number {
  return cubic_bezier_progress(Math.max(0, Math.min(1, (time - start) / (end - start))), curve);
}
/** 小物件共用准备、行动、跟随和安定；不同物体只校准局部位移，不读取时钟。 */
export function story_motion(time: number, amplitude: number, curve: CubicBezier) {
  const stages = icon_tokens.motion.story;
  const prepare = Math.sin(phase(time, 0, stages.prepare_end, curve) * Math.PI) * amplitude;
  const action = phase(time, stages.action_start, stages.action_end, curve) * amplitude;
  const follow = phase(time, stages.follow_start, stages.follow_end, curve) * amplitude;
  // 余韵是有限的局部波形，首尾严格为零；不是开放任意overshoot曲线/物理引擎。
  const settle_time = Math.max(0, Math.min(1, (time - stages.action_end) / (1 - stages.action_end)));
  const settle = Math.sin(settle_time * Math.PI * 2) * (1 - settle_time) * amplitude;
  return { prepare, action, follow, settle };
}
