"use client";

/**
 * 菜单共享视觉外壳。圆角表面只裁剪，内部 presentation 层负责 padding 和滚动。
 * 普通项沿用 Desktop 的 12px 正文、6px 上下留白和 14px 图标，不增加高度或阴影。
 */
import { forwardRef } from "react";
import { cn } from "../lib/utils";
import type { MenuItemShellProps, MenuSurfaceProps } from "../types/menu";

/** 浮层外层：宽度、描边、背景和关闭动画；不可在此增加滚动。 */
export const menu_surface_class_name = "dc-container dc-menu-surface dc-floating-motion min-w-52";
/** 内层：限制可用高度并滚动，滚动条由外层圆角裁剪。 */
export const menu_scroll_class_name = "dc-container-section dc-container-scroll dc-menu-scroll";
/** 菜单项保留 Desktop 既有工具类尺寸，支持宿主覆盖。 */
export const menu_item_shell_class_name = "dc-surface-row dc-menu-item relative flex w-full cursor-default select-none items-center gap-2.5 px-2 py-1.5 text-left text-xs outline-none [&>svg]:size-3.5 [&>svg]:shrink-0";
/** 基础菜单项类。 */
export const menu_item_base_class_name = "dc-menu-item";
/** 导航选中项类，与勾选状态独立。 */
export const menu_item_highlighted_class_name = "dc-menu-item-selected";
/** 菜单交互状态类。 */
export const menu_item_interaction_class_name = "dc-menu-item-interactive";
/** 分组标题类。 */
export const menu_label_class_name = "dc-menu-label";
/** 分隔线类。 */
export const menu_separator_class_name = "dc-menu-separator";
/** 快捷键类。 */
export const menu_shortcut_class_name = "dc-menu-shortcut";

/** 复用菜单圆角裁剪和独立滚动结构；保留宿主表面的识别类。 */
export const MenuSurface = forwardRef<HTMLDivElement, MenuSurfaceProps>(
  function menu_surface({ className, scroll_class_name, children, ...props }, ref) {
    return <div ref={ref} data-surface="floating" className={cn("desktop-menu-surface", menu_surface_class_name, className)} {...props}>
      <div role="presentation" className={cn(menu_scroll_class_name, scroll_class_name)}>{children}</div>
    </div>;
  },
);
MenuSurface.displayName = "MenuSurface";

/** 只提供视觉外壳，菜单原语负责键盘、焦点和 disabled 行为。 */
export const MenuItemShell = forwardRef<HTMLDivElement, MenuItemShellProps>(
  function menu_item_shell({ className, is_selected = false, inset, hidden, ...props }, ref) {
    return <div ref={ref} data-selected={is_selected ? "" : undefined} className={cn(menu_item_shell_class_name, inset && "pl-8", hidden && "hidden", className)} {...props} />;
  },
);
MenuItemShell.displayName = "MenuItemShell";
