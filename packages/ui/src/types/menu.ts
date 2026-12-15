/** SDK 菜单契约；宿主只依赖这些类型，不直接引用底层交互库。 */
import type { HTMLAttributes } from "react";
import type { Menu } from "@base-ui/react/menu";
import type { ContextMenu } from "@base-ui/react/context-menu";

/** 下拉菜单根节点，保留触发器 payload 类型。 */
export type DropdownMenuProps<payload = unknown> = Menu.Root.Props<payload>;
/** 菜单 Portal 的容器和挂载策略。 */
export type DropdownMenuPortalProps = Menu.Portal.Props;
/** 下拉菜单触发器。 */
export interface DropdownMenuTriggerProps extends Menu.Trigger.Props {
  /** 为 true 时复用唯一 React 子元素，并合并事件与 ref。 */
  asChild?: boolean;
}
/** 菜单浮层：外层裁剪，内层滚动。 */
export interface DropdownMenuContentProps extends Menu.Popup.Props {
  /** 内层滚动区样式；高度上限和 overflow 设置在这里。 */
  scroll_class_name?: string;
  /** 相对于触发器的对齐方式，默认 start。 */
  align?: Menu.Positioner.Props["align"];
  /** 沿对齐轴偏移的距离，默认 0。 */
  alignOffset?: Menu.Positioner.Props["alignOffset"];
  /** 展开方向；省略时保留顶层及子菜单的默认逻辑方向。 */
  side?: Menu.Positioner.Props["side"];
  /** 与触发器的间距，默认 4px。 */
  sideOffset?: Menu.Positioner.Props["sideOffset"];
  /** CSS 定位策略；fixed 用于需要与内部滚动容器解耦的锚点浮层。 */
  positionMethod?: Menu.Positioner.Props["positionMethod"];
}
/** 普通菜单项。导航选中状态与勾选状态独立。 */
export interface DropdownMenuItemProps extends Menu.Item.Props {
  /** 是否表示当前所在项，不用于 checkbox/radio 勾选状态。 */
  is_selected?: boolean;
  /** 是否预留左侧缩进。 */
  inset?: boolean;
  /** 危险操作使用成对的交互状态颜色。 */
  variant?: "default" | "destructive";
}
/** Checkbox 菜单项使用固定宽度前导勾选。 */
export interface DropdownMenuCheckboxItemProps extends Menu.CheckboxItem.Props {
  /** 是否额外增加左侧缩进。 */
  inset?: boolean;
}
/** Radio 菜单项在固定宽度的前导位置用实心圆点表示选中。 */
export interface DropdownMenuRadioItemProps extends Menu.RadioItem.Props {
  /** 是否额外增加左侧缩进。 */
  inset?: boolean;
}
/** 子菜单触发项使用普通菜单项的尺寸和交互状态。 */
export interface DropdownMenuSubmenuTriggerProps extends Menu.SubmenuTrigger.Props {
  /** 子菜单当前选项的显示文本，位于箭头前，过长时截断并保留完整提示。 */
  current_value?: string;
  /** 是否增加左侧缩进。 */
  inset?: boolean;
}
/** 菜单分组标题。 */
export interface DropdownMenuLabelProps extends Menu.GroupLabel.Props {
  /** 是否与缩进菜单项的正文对齐。 */
  inset?: boolean;
}
/** 菜单分组参数。 */
export type DropdownMenuGroupProps = Menu.Group.Props;
/** 子菜单根节点参数。 */
export type DropdownMenuSubmenuProps = Menu.SubmenuRoot.Props;
/** 单选菜单分组参数。 */
export type DropdownMenuRadioGroupProps = Menu.RadioGroup.Props;
/** 菜单分隔线参数。 */
export type DropdownMenuSeparatorProps = Menu.Separator.Props;
/** 菜单快捷键提示参数。 */
export type DropdownMenuShortcutProps = HTMLAttributes<HTMLSpanElement>;
/** 右键菜单根节点参数。 */
export type ContextMenuProps = ContextMenu.Root.Props;
/** 右键触发区域保留 div 语义。 */
export interface ContextMenuTriggerProps extends ContextMenu.Trigger.Props {
  /** 为 true 时复用唯一子元素作为右键触发区域。 */
  asChild?: boolean;
}
/** 右键浮层与下拉入口共用定位和滚动契约。 */
export type ContextMenuContentProps = Omit<DropdownMenuContentProps, "positionMethod">;
/** 右键普通项与下拉入口共用动作契约。 */
export type ContextMenuItemProps = DropdownMenuItemProps;
/** 圆角菜单表面。 */
export interface MenuSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  /** 仅作用于内层列表的样式；浮层超出定位器的可用高度时自动滚动。 */
  scroll_class_name?: string;
}
/** 菜单项视觉外壳；交互和 ARIA 由菜单组件注入。 */
export interface MenuItemShellProps extends HTMLAttributes<HTMLDivElement> {
  /** 是否显示当前导航选中状态。 */
  is_selected?: boolean;
  /** 是否增加左侧缩进。 */
  inset?: boolean;
}
