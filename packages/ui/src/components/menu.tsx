"use client";

/** Menu entry points differ only in how a shared action list is opened. */
import { ContextMenu, ContextMenuContent, ContextMenuPortal, ContextMenuTrigger } from "./context-menu";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSubmenu, DropdownMenuSubmenuTrigger,
  DropdownMenuSubContent, DropdownMenuTrigger,
} from "./dropdown-menu";
import { MenuEmpty, MenuGroup, MenuLabel, MenuSeparator } from "./menu-static";
import { MenuItemShell, MenuSurface } from "./menu-surface";

const menu_context = Object.assign(ContextMenu, {
  Trigger: ContextMenuTrigger,
  Content: ContextMenuContent,
  Portal: ContextMenuPortal,
});

const menu_submenu = Object.assign(DropdownMenuSubmenu, {
  Trigger: DropdownMenuSubmenuTrigger,
  Content: DropdownMenuSubContent,
});

const Menu = Object.assign(DropdownMenu, {
  Trigger: DropdownMenuTrigger,
  Content: DropdownMenuContent,
  Portal: DropdownMenuPortal,
  Context: menu_context,
  Submenu: menu_submenu,
  Item: DropdownMenuItem,
  Group: DropdownMenuGroup,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Shortcut: DropdownMenuShortcut,
  CheckboxItem: DropdownMenuCheckboxItem,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Surface: MenuSurface,
  ItemShell: MenuItemShell,
  Static: { Group: MenuGroup, Label: MenuLabel, Separator: MenuSeparator, Empty: MenuEmpty },
});

export { Menu };
