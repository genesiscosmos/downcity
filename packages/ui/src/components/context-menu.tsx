"use client";

/**
 * Downcity ContextMenu 右键菜单组件组。
 *
 * 关键说明（中文）
 * - 基于 Base UI Context Menu 构建，提供键盘导航与焦点管理。
 * - 菜单项必须放在 `ContextMenuGroup` 中，子菜单使用独立组合结构。
 */

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import * as React from "react";

import type { ContextMenuProps, ContextMenuTriggerProps, ContextMenuContentProps } from "../types/menu";
import { DropdownMenuContent } from "./dropdown-menu";
import { use_theme_portal_container } from "./theme-container";

function context_menu({ ...props }: ContextMenuProps) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function context_menu_portal({ container, ...props }: ContextMenuPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" container={container ?? theme_container} {...props} />;
}

/** 右键覆盖区域保持原有 div 和 data-popup-open 语义，并转发实际 DOM ref。 */
const ContextMenuTrigger = React.forwardRef<HTMLDivElement, ContextMenuTriggerProps>(function context_menu_trigger({ asChild, children, onKeyDown, ...props }, ref) {
  function open_from_keyboard(event: Parameters<NonNullable<ContextMenuTriggerProps["onKeyDown"]>>[0]) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.baseUIHandlerPrevented || event.repeat || event.target !== event.currentTarget) return;
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    const target = event.currentTarget;
    const win = target.ownerDocument.defaultView;
    if (!win) return;
    const { left, bottom } = target.getBoundingClientRect();
    // Use the same positioning and focus path as a pointer-opened menu.
    target.dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: left, clientY: bottom, button: 2 }));
  }

  return asChild && React.isValidElement(children)
    ? <ContextMenuPrimitive.Trigger ref={ref} data-slot="context-menu-trigger" onKeyDown={open_from_keyboard} render={children} {...props} />
    : <ContextMenuPrimitive.Trigger ref={ref} data-slot="context-menu-trigger" onKeyDown={open_from_keyboard} {...props}>{children}</ContextMenuPrimitive.Trigger>;
});
ContextMenuTrigger.displayName = "ContextMenuTrigger";

/** 指针坐标定位保留原有零间距；不指定 side，子菜单由底层决定逻辑方向。 */
const ContextMenuContent = React.forwardRef<HTMLDivElement, ContextMenuContentProps>(function context_menu_content({ sideOffset = 0, ...props }, ref) {
  return <DropdownMenuContent ref={ref} sideOffset={sideOffset} data-slot="context-menu-content" {...props} />;
});

const ContextMenuPortal = context_menu_portal;
export {
  context_menu as ContextMenu,
  ContextMenuContent,
  ContextMenuPortal,
  ContextMenuTrigger,
};
