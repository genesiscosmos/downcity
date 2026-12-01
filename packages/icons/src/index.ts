/** 核心入口：无 React、DOM 和全库 registry。 */
export { get_static_svg } from "./core/serialize";
export { evaluate_icon } from "./core/evaluate";
export { resolve_paint } from "./core/paint";
export { icon_tokens } from "./core/design_tokens";
export { default_motion, evaluate_motion, cubic_bezier_progress, validate_motion } from "./core/motion";
export type { MotionSpec, MotionTrack, IconMotionFrame, CubicBezier } from "./types/motion";
export type { IconDefinition, IconNode, IconVariant, IconState, IconPaint, IconPart, StaticIconOptions } from "./types/definition";
