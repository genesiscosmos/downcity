/** 有限的时间协议；时钟由调用方拥有，形变由图形定义拥有。 */
import type { IconPart } from "./definition";
export interface MotionTrack {
  /** 相对线性时间的开始位置，范围 0–1。 */
  start: number;
  /** 相对线性时间的结束位置，必须大于 start 且不超过 1。 */
  end: number;
}
export interface MotionSpec {
  /** 单程时长（毫秒），80–2000；单次往返使用两程。 */
  duration: number;
  /** CSS cubic-bezier 控制点；四值限定 0–1，避免越界/弹性姿态。 */
  cubic_bezier: readonly [number, number, number, number];
  /** 几何力度 0–1.5；零保持静止，不扩张时间进度。 */
  amplitude: number;
  /** 按视觉部件覆盖时段；缺省部件使用完整时段。 */
  tracks: Readonly<Partial<Record<IconPart, MotionTrack>>>;
}
export interface IconMotionFrame {
  /** 各部件时段内的线性时间，供因果阶段求值；不重复整体缓动。 */
  times: Readonly<Record<IconPart, number>>;
  /** 已验证曲线，阶段内复用；不允许几何余韵放宽控制点边界。 */
  curve: CubicBezier;
  /** 全程缓动姿态；不等于线性时间。 */
  progress: number;
  /** 各部件在各自时段内的缓动姿态，均为 0–1。 */
  parts: Readonly<Record<IconPart, number>>;
  /** 几何层的运动力度，绝不用于扩张 progress。 */
  amplitude: number;
}
/** 调校台复用的有限贝塞尔参数类型。 */
export type CubicBezier = MotionSpec["cubic_bezier"];
