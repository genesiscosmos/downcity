"use client";

/**
 * 菜单共享视觉外壳。圆角表面只裁剪，内部 presentation 层负责 padding 和滚动。
 * 普通项的高度和上下留白由共享菜单样式管理，保留 12px 正文和 14px 图标。
 */
import { use_surface } from "./surface-provider";
import { forwardRef, useEffect, useImperativeHandle, useRef, type HTMLAttributes } from "react";
import { cn } from "../lib/utils";
import { Panel } from "./panel";
import type { MenuItemShellProps, MenuSurfaceProps } from "../types/menu";

/** 浮层外层：宽度、描边、背景和关闭动画；不可在此增加滚动。 */
export const menu_surface_class_name = "dc-menu-surface dc-floating-motion";
/** 内层：限制可用高度并滚动，滚动条由外层圆角裁剪。 */
export const menu_scroll_class_name = "dc-menu-scroll";
/** 菜单项使用共享样式，宿主可显式调整布局。 */
export const menu_item_shell_class_name = "dc-menu-item";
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

/** Menu.Surface 和选择列表共用的外层，原语在同一个节点上挂载定位与焦点属性。 */
export const MenuSurfaceFrame = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function menu_surface_frame({ className, ...props }, ref) {
    return <Panel density="compact" ref={ref} data-surface={use_surface("Menu")} className={cn(menu_surface_class_name, className)} {...props} />;
  },
);

/** 将留白与滚动交给同一个节点；Select 的 listbox 也直接挂在这一层。 */
export const MenuScrollBody = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function menu_scroll_body({ className, ...props }, ref) {
    const list_ref = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => list_ref.current!, []);
    useEffect(() => {
      const list = list_ref.current;
      if (!list) return;

      // A wheel gesture on a short menu must not scroll the host or move the popup.
      const stop_boundary_scroll = (event: WheelEvent) => {
        if (event.ctrlKey || !event.cancelable || event.deltaY === 0) return;
        const remaining = list.scrollHeight - list.clientHeight;
        const at_boundary = remaining <= 1 || (event.deltaY < 0 ? list.scrollTop <= 0 : list.scrollTop >= remaining - 1);
        if (at_boundary) event.preventDefault();
      };
      list.addEventListener("wheel", stop_boundary_scroll, { passive: false });
      return () => list.removeEventListener("wheel", stop_boundary_scroll);
    }, []);

    return <Panel.Body scroll ref={list_ref} className={cn(menu_scroll_class_name, className)} {...props} />;
  },
);

/** 普通菜单不含固定分区，使用展示型列表承载所有菜单项。 */
export const MenuSurface = forwardRef<HTMLDivElement, MenuSurfaceProps>(
  function menu_surface({ scroll_class_name, children, ...props }, ref) {
    return <MenuSurfaceFrame ref={ref} {...props}>
      <MenuScrollBody role="presentation" className={scroll_class_name}>{children}</MenuScrollBody>
    </MenuSurfaceFrame>;
  },
);
MenuSurface.displayName = "MenuSurface";

/** 只提供视觉外壳，菜单原语负责键盘、焦点和 disabled 行为。 */
export const MenuItemShell = forwardRef<HTMLDivElement, MenuItemShellProps>(
  function menu_item_shell({ className, is_selected = false, inset, hidden, ...props }, ref) {
    return <div ref={ref} data-selected={is_selected || undefined} data-inset={inset} className={cn(menu_item_shell_class_name, hidden && "hidden", className)} {...props} />;
  },
);
MenuItemShell.displayName = "MenuItemShell";
