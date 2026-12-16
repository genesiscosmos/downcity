"use client";

/**
 * Downcity DropdownMenu 组件组。
 *
 * 关键说明（中文）
 * - 统一基于 Base UI Menu 构建，保持交互可访问性。
 * - 默认使用适合 Console 与 Homepage 共用的轻量浮层样式。
 */

import { use_surface } from "./surface-provider";
import * as React from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { TbCheck, TbChevronRight } from "react-icons/tb";

import { cn } from "../lib/utils";
import type {
  DropdownMenuProps, DropdownMenuPortalProps, DropdownMenuTriggerProps,
  DropdownMenuContentProps, DropdownMenuItemProps, DropdownMenuCheckboxItemProps,
  DropdownMenuRadioItemProps, DropdownMenuSubmenuTriggerProps, DropdownMenuLabelProps,
  DropdownMenuGroupProps, DropdownMenuSubmenuProps, DropdownMenuRadioGroupProps,
  DropdownMenuSeparatorProps, DropdownMenuShortcutProps,
} from "../types/menu";
import { panel_popup_render } from "./panel";
import { MenuSurface, menu_surface_class_name, menu_item_shell_class_name } from "./menu-surface";
import { use_theme_portal_container } from "./theme-container";

function dropdown_menu<payload = unknown>({ ...props }: DropdownMenuProps<payload>) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function dropdown_menu_portal({ container, ...props }: DropdownMenuPortalProps) {
  const theme_container = use_theme_portal_container();
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" container={container ?? theme_container} {...props} />;
}

/** 复用触发元素，保留 nativeButton、render 与合并后的 ref。 */
const DropdownMenuTrigger = React.forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  function dropdown_menu_trigger({ asChild, children, nativeButton, ...props }, ref) {
    return asChild && React.isValidElement(children)
      ? <MenuPrimitive.Trigger ref={ref} data-slot="dropdown-menu-trigger" render={children} nativeButton={nativeButton ?? true} {...props} />
      : <MenuPrimitive.Trigger ref={ref} data-slot="dropdown-menu-trigger" nativeButton={nativeButton} {...props}>{children}</MenuPrimitive.Trigger>;
  },
);
DropdownMenuTrigger.displayName = "DropdownMenuTrigger";

/** side 不写死：子菜单必须继承 inline-end，而顶层仍由交互库默认向下。 */
const DropdownMenuContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(function dropdown_menu_content({
  align = "start",
  alignOffset = 0,
  side,
  sideOffset = 4,
  positionMethod,
  className,
  scroll_class_name,
  render,
  ...props
}, ref) {
  return (
    <DropdownMenuPortal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        positionMethod={positionMethod}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          data-surface={use_surface("Menu")}
          ref={ref}
          render={render ? panel_popup_render("compact", render) : <MenuSurface scroll_class_name={scroll_class_name} />}
          className={(control_state) => cn(
            render && menu_surface_class_name,
            typeof className === "function" ? className(control_state) : className,
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </DropdownMenuPortal>
  );
});
DropdownMenuContent.displayName = "DropdownMenuContent";

const DropdownMenuGroup = React.forwardRef<HTMLDivElement, DropdownMenuGroupProps>(function dropdown_menu_group({ className, ...props }, ref) {
  return <MenuPrimitive.Group ref={ref} data-slot="dropdown-menu-group" className={state => cn("dc-menu-group", typeof className === "function" ? className(state) : className)} {...props} />;
});
DropdownMenuGroup.displayName = "DropdownMenuGroup";

const DropdownMenuLabel = React.forwardRef<HTMLDivElement, DropdownMenuLabelProps>(function dropdown_menu_label({
  className,
  inset,
  ...props
}, ref) {
  return (
    <MenuPrimitive.GroupLabel
      ref={ref}
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={(state) => cn(
        "dc-menu-label",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
});
DropdownMenuLabel.displayName = "DropdownMenuLabel";

/** 普通项沿用共享外壳；传入 render 时仍保留菜单样式与状态。 */
const DropdownMenuItem = React.forwardRef<HTMLDivElement, DropdownMenuItemProps>(function dropdown_menu_item({
  className, inset, is_selected, variant = "default", render, ...props
}, ref) {
  return <MenuPrimitive.Item
    ref={ref}
    data-slot="dropdown-menu-item"
    data-inset={inset}
    data-selected={is_selected || undefined}
    data-variant={variant}
    render={render}
    className={(control_state) => cn(menu_item_shell_class_name, typeof className === "function" ? className(control_state) : className)}
    {...props}
  />;
});
DropdownMenuItem.displayName = "DropdownMenuItem";

function dropdown_menu_sub({ ...props }: DropdownMenuSubmenuProps) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

/** 子菜单触发器与普通项同尺寸，默认悬停和键盘右键打开。 */
const DropdownMenuSubmenuTrigger = React.forwardRef<HTMLDivElement, DropdownMenuSubmenuTriggerProps>(function dropdown_menu_sub_trigger({
  className, inset, children, current_value, render, ...props
}, ref) {
  return <MenuPrimitive.SubmenuTrigger
    ref={ref}
    data-slot="dropdown-menu-sub-trigger"
    data-inset={inset}
    render={render}
    className={(control_state) => cn(menu_item_shell_class_name, typeof className === "function" ? className(control_state) : className)}
    {...props}
  >
    {children}
    {current_value && <span className="dc-menu-current-value" title={current_value}>{current_value}</span>}
    <TbChevronRight className="dc-menu-sub-arrow" aria-hidden />
  </MenuPrimitive.SubmenuTrigger>;
});
DropdownMenuSubmenuTrigger.displayName = "DropdownMenuSubmenuTrigger";

/** 独立子菜单入口复用相同浮层，不指定 side，保留逻辑方向和碰撞翻转。 */
const DropdownMenuSubContent = React.forwardRef<HTMLDivElement, DropdownMenuContentProps>(function dropdown_menu_sub_content(props, ref) {
  return <DropdownMenuContent ref={ref} data-slot="dropdown-menu-sub-content" {...props} />;
});
DropdownMenuSubContent.displayName = "DropdownMenuSubContent";

/** 勾选只由前导对勾表达；未勾选仍占位，closeOnClick 保留交互库默认 false。 */
const DropdownMenuCheckboxItem = React.forwardRef<HTMLDivElement, DropdownMenuCheckboxItemProps>(function dropdown_menu_checkbox_item({
  className, children, inset, render, ...props
}, ref) {
  return <MenuPrimitive.CheckboxItem
    ref={ref}
    data-slot="dropdown-menu-checkbox-item"
    data-inset={inset}
    render={render}
    className={(control_state) => cn(menu_item_shell_class_name, typeof className === "function" ? className(control_state) : className)}
    {...props}
  >
    <MenuPrimitive.CheckboxItemIndicator keepMounted className="dc-menu-check">
      <TbCheck aria-hidden />
    </MenuPrimitive.CheckboxItemIndicator>
    {children}
  </MenuPrimitive.CheckboxItem>;
});
DropdownMenuCheckboxItem.displayName = "DropdownMenuCheckboxItem";

const DropdownMenuRadioGroup = React.forwardRef<HTMLDivElement, DropdownMenuRadioGroupProps>(function dropdown_menu_radio_group({ className, ...props }, ref) {
  return <MenuPrimitive.RadioGroup ref={ref} data-slot="dropdown-menu-radio-group" className={state => cn("dc-menu-group", typeof className === "function" ? className(state) : className)} {...props} />;
});
DropdownMenuRadioGroup.displayName = "DropdownMenuRadioGroup";

const DropdownMenuRadioItem = React.forwardRef<HTMLDivElement, DropdownMenuRadioItemProps>(function dropdown_menu_radio_item({
  className, children, inset, render, ...props
}, ref) {
  return <MenuPrimitive.RadioItem
    ref={ref}
    data-slot="dropdown-menu-radio-item"
    data-inset={inset}
    render={render}
    className={(control_state) => cn(menu_item_shell_class_name, typeof className === "function" ? className(control_state) : className)}
    {...props}
  >
    <MenuPrimitive.RadioItemIndicator keepMounted className="dc-menu-check">
      <span className="dc-menu-radio-dot" aria-hidden />
    </MenuPrimitive.RadioItemIndicator>
    {children}
  </MenuPrimitive.RadioItem>;
});
DropdownMenuRadioItem.displayName = "DropdownMenuRadioItem";

const DropdownMenuSeparator = React.forwardRef<HTMLDivElement, DropdownMenuSeparatorProps>(function dropdown_menu_separator({
  className,
  ...props
}, ref) {
  return (
    <MenuPrimitive.Separator
      ref={ref}
      data-slot="dropdown-menu-separator"
      className={(state) => cn("dc-menu-separator", typeof className === "function" ? className(state) : className)}
      {...props}
    />
  );
});
DropdownMenuSeparator.displayName = "DropdownMenuSeparator";

const DropdownMenuShortcut = React.forwardRef<HTMLSpanElement, DropdownMenuShortcutProps>(function dropdown_menu_shortcut({
  className,
  ...props
}, ref) {
  return (
    <span
      ref={ref}
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "dc-menu-shortcut",
        className,
      )}
      {...props}
    />
  );
});
DropdownMenuShortcut.displayName = "DropdownMenuShortcut";

const DropdownMenuPortal = dropdown_menu_portal;

export {
  dropdown_menu as DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  dropdown_menu_sub as DropdownMenuSubmenu,
  DropdownMenuSubContent,
  DropdownMenuSubmenuTrigger,
  DropdownMenuTrigger,
};
