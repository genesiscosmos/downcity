"use client";

/**
 * Downcity DropdownMenu 组件组。
 *
 * 关键说明（中文）
 * - 统一基于 Base UI Menu 构建，保持交互可访问性。
 * - 默认使用适合 Console 与 Homepage 共用的轻量浮层样式。
 */

import type * as React from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function dropdown_menu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function dropdown_menu_portal({ container, ...props }: MenuPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" container={container ?? theme_container} {...props} />;
}

function dropdown_menu_trigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function dropdown_menu_content({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  scroll_class_name,
  children,
  ...props
}: MenuPrimitive.Popup.Props & {
  /** Inner scroll region classes; put content height limits here. */
  scroll_class_name?: string;
} &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <DropdownMenuPortal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          data-surface="floating"
          className={(state) => cn(
            "dc-container dc-menu-surface dc-floating-motion",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        >
          <div role="presentation" className={cn("dc-container-section dc-container-scroll dc-menu-scroll", scroll_class_name)}>{children}</div>
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </DropdownMenuPortal>
  );
}

function dropdown_menu_group({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function dropdown_menu_label({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  /** Reserve leading space to align with indented menu items. */
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={(state) => cn(
        "dc-menu-label",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function dropdown_menu_item({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  /** Reserve leading space to align with items that contain icons. */
  inset?: boolean;
  /** Semantic color pairing for the action and all interactive states. */
  variant?: "default" | "destructive";
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={(state) => cn(
        "group/dropdown-menu-item dc-menu-item",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

function dropdown_menu_sub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

function dropdown_menu_sub_trigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  /** Align the submenu trigger label with indented menu items. */
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function dropdown_menu_sub_content({
  align = "start",
  alignOffset = -3,
  side = "right",
  sideOffset = 0,
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      className={(state) => cn("w-auto", typeof className === "function" ? className(state) : className)}
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  );
}

function dropdown_menu_checkbox_item({
  className,
  children,
  checked,
  inset,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  /** Reserve leading space while retaining the trailing checkbox indicator. */
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable dc-menu-item-trailing-indicator",
        typeof className === "function" ? className(state) : className,
      )}
      checked={checked}
      {...props}
    >
      <span
        className="dc-menu-item-indicator"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

function dropdown_menu_radio_group({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function dropdown_menu_radio_item({
  className,
  children,
  inset,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  /** Reserve leading space while retaining the trailing radio indicator. */
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={(state) => cn(
        "dc-menu-item dc-menu-item-comfortable dc-menu-item-trailing-indicator",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    >
      <span
        className="dc-menu-item-indicator"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

function dropdown_menu_separator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={(state) => cn("dc-menu-separator", typeof className === "function" ? className(state) : className)}
      {...props}
    />
  );
}

function dropdown_menu_shortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "dc-menu-shortcut",
        className,
      )}
      {...props}
    />
  );
}

// Public React component names remain stable while implementations follow SDK naming conventions.
const DropdownMenuPortal = dropdown_menu_portal;
const DropdownMenuContent = dropdown_menu_content;

export {
  dropdown_menu as DropdownMenu,
  dropdown_menu_checkbox_item as DropdownMenuCheckboxItem,
  DropdownMenuContent,
  dropdown_menu_group as DropdownMenuGroup,
  dropdown_menu_item as DropdownMenuItem,
  dropdown_menu_label as DropdownMenuLabel,
  DropdownMenuPortal,
  dropdown_menu_radio_group as DropdownMenuRadioGroup,
  dropdown_menu_radio_item as DropdownMenuRadioItem,
  dropdown_menu_separator as DropdownMenuSeparator,
  dropdown_menu_shortcut as DropdownMenuShortcut,
  dropdown_menu_sub as DropdownMenuSub,
  dropdown_menu_sub_content as DropdownMenuSubContent,
  dropdown_menu_sub_trigger as DropdownMenuSubTrigger,
  dropdown_menu_trigger as DropdownMenuTrigger,
};
