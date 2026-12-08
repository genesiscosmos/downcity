/** SDK Popover 契约；定位、事件及 render 类型由 SDK 统一提供。 */
import type { Popover } from "@base-ui/react/popover";

/** 浮层根节点，保留外部触发器 payload 类型。 */
export type PopoverProps<payload = unknown> = Popover.Root.Props<payload>;
/** 浮层触发器。 */
export interface PopoverTriggerProps extends Popover.Trigger.Props {
  /** 为 true 时复用唯一子元素，合并事件与 ref。 */
  asChild?: boolean;
}
/** 零 padding 浮层，内容自行标记容器分区和滚动区域。 */
export interface PopoverContentProps extends Popover.Popup.Props {
  /** 对齐方向，默认 center。 */
  align?: Popover.Positioner.Props["align"];
  /** 沿对齐轴偏移的距离，默认 0。 */
  alignOffset?: Popover.Positioner.Props["alignOffset"];
  /** 与锚点的间距，默认 4px。 */
  sideOffset?: Popover.Positioner.Props["sideOffset"];
  /** 展开方向，默认 bottom。 */
  side?: Popover.Positioner.Props["side"];
  /** 定位锚点，省略时使用触发器，可传整行元素。 */
  anchor?: Popover.Positioner.Props["anchor"];
  /** 碰撞时的翻转、平移及跨轴策略。 */
  collisionAvoidance?: Popover.Positioner.Props["collisionAvoidance"];
  /** 关闭后保留挂载，用于保留未提交的内容状态，默认 false。 */
  keepMounted?: boolean;
}
