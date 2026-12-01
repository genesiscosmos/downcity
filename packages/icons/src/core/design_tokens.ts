/** 图标体系的最小语义变量；尺寸/主题归宿主，控制点归各图标，时序只在此定义。 */
export const icon_tokens = Object.freeze({
  /** 轮廓可读性与材质细边分别校准；不是把粗轮廓描在彩色面外。 */
  stroke: Object.freeze({ boundary: 1.75, detail: 1.5, material_edge: 0.85, material_detail: 0.95, highlight: 0.65, symbol_edge: 2.5, symbol_face: 1.25 }),
  /** 同一交互节奏与唯一业务循环周期；不向每张图分配自由时长。 */
  motion: Object.freeze({
    interaction_duration: 640,
    /** 因果阶段共享，部件不要求同时起止；余韵只在几何内有限表达。 */
    story: Object.freeze({ prepare_end: 0.2, action_start: 0.12, action_end: 0.64, follow_start: 0.28, follow_end: 0.84 }),
    running_duration: 1000,
    curve: Object.freeze([0.32, 0, 0.2, 1] as const),
  }),
});
