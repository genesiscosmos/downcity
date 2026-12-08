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
import { MenuSurface, menu_surface_class_name } from "./menu-surface";
import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function context_menu({ ...props }: ContextMenuProps) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function context_menu_portal({ container, ...props }: ContextMenuPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" container={container ?? theme_container} {...props} />;
}

/** 右键覆盖区域保持原有 div 和 data-popup-open 语义，并转发实际 DOM ref。 */
const ContextMenuTrigger = React.forwardRef<HTMLDivElement, ContextMenuTriggerProps>(function context_menu_trigger({ asChild, children, ...props }, ref) {
  return asChild && React.isValidElement(children)
    ? <ContextMenuPrimitive.Trigger ref={ref} data-slot="context-menu-trigger" render={children} {...props} />
    : <ContextMenuPrimitive.Trigger ref={ref} data-slot="context-menu-trigger" {...props}>{children}</ContextMenuPrimitive.Trigger>;
});
ContextMenuTrigger.displayName = "ContextMenuTrigger";

/** 指针坐标定位保留原有零间距；不指定 side，子菜单由底层决定逻辑方向。 */
const ContextMenuContent = React.forwardRef<HTMLDivElement, ContextMenuContentProps>(function context_menu_content({
  align = "start",
  alignOffset = 0,
  side,
  sideOffset = 0,
  className,
  scroll_class_name,
  render,
  ...props
}, ref) {
  return (
    <ContextMenuPortal>
      <ContextMenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          data-surface="floating"
          ref={ref}
          render={render ?? <MenuSurface scroll_class_name={scroll_class_name} />}
          className={(control_state) => cn("desktop-menu-surface", menu_surface_class_name, typeof className === "function" ? className(control_state) : className)}
          {...props}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPortal>
  );
});
ContextMenuContent.displayName = "ContextMenuContent";

/** ContextMenu 的项和分组与 Menu 共用上下文，统一使用 SDK 的同一套 styled 封装。 */
export {
  DropdownMenuGroup as ContextMenuGroup,
  DropdownMenuItem as ContextMenuItem,
  DropdownMenuLabel as ContextMenuLabel,
  DropdownMenuCheckboxItem as ContextMenuCheckboxItem,
  DropdownMenuRadioGroup as ContextMenuRadioGroup,
  DropdownMenuRadioItem as ContextMenuRadioItem,
  DropdownMenuSeparator as ContextMenuSeparator,
  DropdownMenuShortcut as ContextMenuShortcut,
  DropdownMenuSubmenu as ContextMenuSub,
  DropdownMenuSubmenuTrigger as ContextMenuSubTrigger,
} from "./dropdown-menu";

const ContextMenuPortal = context_menu_portal;
export {
  context_menu as ContextMenu,
  ContextMenuContent,
  ContextMenuContent as ContextMenuSubContent,
  ContextMenuPortal,
  ContextMenuTrigger,
};
