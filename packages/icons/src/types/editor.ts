/** 画布状态和手势协议。状态采用不可变快照，历史由各画布分别持有。 */
import type {Mode, Pt} from "./geometry";
import type {Shape} from "./shapes";
export type Tool = "fill" | "brush" | "erase" | "line" | "arc";
export type HitTest = (shapes: Shape[], point: Pt) => Shape | null;
export type Gesture = {
  /** 指针按下时选定的工具，整次手势保持一致。 */
  tool: Tool;
  /** 本次手势使用的颜色。 */
  color: string;
  /** 本次手势使用的线宽，单位为画布坐标。 */
  weight: number;
  /** 指针依次经过的位置，首点为起点。 */
  points: Pt[];
  /** 擦除过程中已选中的图形标识，提交前仅隐藏。 */
  erased: string[];
};
export type EditorState = {
  /** 画布用途。两个模式都使用 422 × 422 圆角画布。 */
  mode: Mode;
  /** 已提交的有序图形，末项位于最上层。 */
  shapes: Shape[];
  /** 最多 40 次已提交快照，单次手势只产生一次撤销记录。 */
  history: Shape[][];
  /** 进行中的指针手势，空值表示未绘制。 */
  gesture: Gesture | null;
  /** 当前手势的临时图形，不进入导出与撤销历史。 */
  draft: Shape | null;
};
