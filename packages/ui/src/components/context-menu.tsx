"use client";

/**
 * Downcity ContextMenu 右键菜单组件组。
 *
 * 关键说明（中文）
 * - 基于 Base UI Context Menu 构建，提供键盘导航与焦点管理。
 * - 菜单项必须放在 `ContextMenuGroup` 中，子菜单使用独立组合结构。
 */

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import type * as React from "react";

import type {
  DowncityContextMenuContentProps,
  DowncityContextMenuItemProps,
} from "../types/components";
import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function context_menu({ ...props }: ContextMenuPrimitive.Root.Props) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function context_menu_portal({ container, ...props }: ContextMenuPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" container={container ?? theme_container} {...props} />;
}

function context_menu_trigger({ ...props }: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

function context_menu_content({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  scroll_class_name,
  children,
  ...props
}: DowncityContextMenuContentProps) {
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
          className={(state) => cn(
            "dc-container dc-menu-surface dc-floating-motion",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        >
          <div role="presentation" className={cn("dc-container-section dc-container-scroll dc-menu-scroll", scroll_class_name)}>{children}</div>
        </ContextMenuPrimitive.Popup>
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPortal>
  );
}

function context_menu_group({ ...props }: ContextMenuPrimitive.Group.Props) {
  return <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />;
}

function context_menu_label({
  className,
  ...props
}: ContextMenuPrimitive.GroupLabel.Props) {
  return (
    <ContextMenuPrimitive.GroupLabel
      data-slot="context-menu-label"
      className={(state) => cn(
        "dc-menu-label",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function context_menu_item({
  className,
  inset,
  variant = "default",
  ...props
}: DowncityContextMenuItemProps) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={(state) => cn(
        "group/context-menu-item dc-menu-item",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function context_menu_checkbox_item({
  className,
  children,
  checked,
  ...props
}: ContextMenuPrimitive.CheckboxItem.Props) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable dc-menu-item-trailing-indicator gap-2",
        typeof className === "function" ? className(state) : className,
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex items-center justify-center">
        <ContextMenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className="size-4" />
        </ContextMenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

function context_menu_radio_group({ ...props }: ContextMenuPrimitive.RadioGroup.Props) {
  return <ContextMenuPrimitive.RadioGroup data-slot="context-menu-radio-group" {...props} />;
}

function context_menu_radio_item({
  className,
  children,
  ...props
}: ContextMenuPrimitive.RadioItem.Props) {
  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable dc-menu-item-trailing-indicator gap-2",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex items-center justify-center">
        <ContextMenuPrimitive.RadioItemIndicator>
          <CheckIcon className="size-4" />
        </ContextMenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  );
}

function context_menu_separator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={(state) => cn("dc-menu-separator", typeof className === "function" ? className(state) : className)}
      {...props}
    />
  );
}

function context_menu_shortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(
        "dc-menu-shortcut",
        className,
      )}
      {...props}
    />
  );
}

function context_menu_sub({ ...props }: ContextMenuPrimitive.SubmenuRoot.Props) {
  return <ContextMenuPrimitive.SubmenuRoot data-slot="context-menu-sub" {...props} />;
}

function context_menu_sub_trigger({
  className,
  children,
  ...props
}: ContextMenuPrimitive.SubmenuTrigger.Props) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      data-slot="context-menu-sub-trigger"
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable gap-2",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4" />
    </ContextMenuPrimitive.SubmenuTrigger>
  );
}

function context_menu_sub_content({
  align = "start",
  alignOffset = -3,
  side = "right",
  sideOffset = 0,
  ...props
}: DowncityContextMenuContentProps) {
  return (
    <ContextMenuContent
      data-slot="context-menu-sub-content"
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  );
}

// Composition uses public React names without changing the primitive or its ref target.
const ContextMenuPortal = context_menu_portal;
const ContextMenuContent = context_menu_content;

export {
  context_menu as ContextMenu,
  context_menu_checkbox_item as ContextMenuCheckboxItem,
  ContextMenuContent,
  context_menu_group as ContextMenuGroup,
  context_menu_item as ContextMenuItem,
  context_menu_label as ContextMenuLabel,
  ContextMenuPortal,
  context_menu_radio_group as ContextMenuRadioGroup,
  context_menu_radio_item as ContextMenuRadioItem,
  context_menu_separator as ContextMenuSeparator,
  context_menu_shortcut as ContextMenuShortcut,
  context_menu_sub as ContextMenuSub,
  context_menu_sub_content as ContextMenuSubContent,
  context_menu_sub_trigger as ContextMenuSubTrigger,
  context_menu_trigger as ContextMenuTrigger,
};
