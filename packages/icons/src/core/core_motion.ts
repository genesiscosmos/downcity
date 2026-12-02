/** Downcity母版动作：固定接点、活动单元交接、短停后归位。只返回几何相位，不拥有业务状态。 */
import { default_motion, cubic_bezier_progress } from "./motion";
/** 三图共享节奏与线重；坐标/接点归每张定义，不让使用者逐图调参。 */
export const core_tokens = Object.freeze({
  boundary: 1.5, edge: .75, content: 1.1, light: .5, corner: 1.5,
  duration: 880,
  prepare_end: .12, transfer_end: .48, hold_end: .60,
});
export const core_motion = Object.freeze({ ...default_motion, duration: core_tokens.duration });
/** 一次完整示范：小幅反向准备→交接→停留→归位；首尾相同，不冒充实际业务完成。 */
export function core_transfer(time: number, amplitude: number, delay = 0): number {
  const t = Math.max(0, Math.min(1, (time - delay) / (1 - delay)));
  const ease = (value: number) => cubic_bezier_progress(value, core_motion.cubic_bezier);
  const { prepare_end, transfer_end, hold_end } = core_tokens;
  const phase = t < prepare_end ? -.055 * Math.sin(t / prepare_end * Math.PI)
    : t < transfer_end ? ease((t - prepare_end) / (transfer_end - prepare_end))
    : t < hold_end ? 1
    : 1 - ease((t - hold_end) / (1 - hold_end));
  // 力度上限不会让单元离开自己的有界轨道。
  return phase * Math.min(amplitude, 1.2);
}
/** 避免动态路径把浮点尾数写进静态资源，保留两位足够表达运动。 */
export function core_number(value: number): number { return Math.round(value * 100) / 100; }
/** 同一转折半径的实体片，不对根SVG做缩放或位移。 */
export function core_panel(x: number, y: number, width: number, height: number, radius: number = core_tokens.corner): string {
  const n = core_number;
  return `M${n(x + radius)} ${n(y)} H${n(x + width - radius)} Q${n(x + width)} ${n(y)} ${n(x + width)} ${n(y + radius)} V${n(y + height - radius)} Q${n(x + width)} ${n(y + height)} ${n(x + width - radius)} ${n(y + height)} H${n(x + radius)} Q${n(x)} ${n(y + height)} ${n(x)} ${n(y + height - radius)} V${n(y + radius)} Q${n(x)} ${n(y)} ${n(x + radius)} ${n(y)} Z`;
}
