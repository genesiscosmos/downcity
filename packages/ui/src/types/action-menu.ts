/** 下拉更多入口与整行右键入口共享的 SDK 组合契约。 */
import type { ReactElement, ReactNode } from "react";

/** 两个入口共享唯一一份菜单动作定义，并在打开时互斥。 */
export interface ActionMenuProps {
  /** 已有的更多操作按钮；SDK 直接复用其元素、事件和 ref。 */
  trigger: ReactElement;
  /** 唯一的菜单内容定义，动作与禁用条件在两个入口保持一致。 */
  children: ReactNode;
  /** 接收更多入口并返回完整行，提供整行右键能力；省略时仅显示下拉入口。 */
  render_target?(menu: ReactNode): ReactElement;
}

/** 业务菜单可选的整行右键组合能力。 */
export interface ActionMenuTargetProps {
  /** 将更多入口放回现有行布局，业务弹窗仍由调用方统一持有。 */
  render_target?: ActionMenuProps["render_target"];
}
