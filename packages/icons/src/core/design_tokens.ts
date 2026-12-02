/** 语义变量的唯一模块；新静态母版与待迁移历史实现分开标记，避免逐图私设数值。 */
export const static_tokens = Object.freeze({
  /** 规范v1的静态坐标基线；不是另一套宿主尺寸。 */
  grid: 24, inset: 2,
  /** 纯轮廓1.75；线＋色面的彩色轮廓1.25，避免填充与粗边叠加过重。 */
  stroke: Object.freeze({ outline: 1.75, color_contour: 1.25, detail: 1.5, material_edge: .8, material_mark: 1, highlight: .5 }),
  /** 主体与内部必要部件的转折。 */
  radius: Object.freeze({ body: 2, part: 1 }),
});
/** 下方为未迁移历史动作/图形的变量，不代表规范v1已经全库落地。 */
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
