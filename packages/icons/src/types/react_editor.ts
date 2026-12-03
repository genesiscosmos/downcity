/** React 编辑器与场景视图属性；宿主持有业务数据，组件持有当前编辑会话。 */
import type {SVGProps} from "react";
import type {Mode} from "./geometry";
import type {Shape} from "./shapes";
import type {GalleryParams} from "./gallery";
export type SceneProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  /** 要绘制的画布模式。 */
  mode: Mode;
  /** 由底到顶的图形列表。 */
  shapes: Shape[];
  /** 是否绘制画布边框，默认开启。 */
  framed?: boolean;
};
export type EditorProps = {
  /** 初次挂载时生成场景的种子；省略时从空画布开始。后续编辑由组件持有。 */
  initial_seed?: string;
  /** 初始画布用途，默认 avatar；两个用途分别保留场景与撤销历史。 */
  initial_mode?: Mode;
  /** 初次生成时固定的主体、装饰与配色名称。未知名称抛出 GalleryError。 */
  initial_params?: GalleryParams;
  /** 每次提交或撤销后的通知，返回独立图形副本；切换模式时也通知当前场景。 */
  on_change?: (shapes: Shape[], mode: Mode) => void;
  /** 外层布局类名；编辑器沿用宿主的 Downcity UI 主题。 */
  className?: string;
};
export type PinSelectProps = {
  /** 选择控件及随机选项的可访问名称。 */
  label: string;
  /** 目录提供的所有可选名称。 */
  names: readonly string[];
  /** 当前固定名称；空字符串表示随机。 */
  value: string;
  /** 选项变化时通知调用者。 */
  on_change: (value: string) => void;
};
