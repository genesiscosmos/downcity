/**
 * Downcity Menu 纯展示基础原语。
 *
 * 关键说明（中文）
 * - 复用 Vibecape 的菜单 surface、分组、空态与加载态。
 * - 不替代 Base UI DropdownMenu 或 ContextMenu 的焦点管理。
 */

import type * as React from "react";

import { cn } from "../lib/utils";

/** Keep the scroll region inside the rounded clipping boundary. */
function menu_surface({ className, scroll_class_name, children, ...props }: React.ComponentProps<"div"> & {
  /** Inner scroll region classes, including any content height limit. */
  scroll_class_name?: string;
}) {
  return <div data-surface="floating" className={cn("dc-container dc-menu-surface", className)} {...props}>
    <div role="presentation" className={cn("dc-container-section dc-container-scroll dc-menu-scroll", scroll_class_name)}>{children}</div>
  </div>;
}

function menu_group({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("dc-menu-group", className)} {...props} />;
}

function menu_label({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="menu-label" className={cn("dc-menu-label", className)} {...props} />;
}

function menu_separator({ className, ...props }: React.ComponentProps<"div">) {
  return <div role="separator" className={cn("dc-menu-separator", className)} {...props} />;
}

function menu_empty({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("dc-menu-empty", className)} {...props} />;
}

export {
  menu_empty as MenuEmpty,
  menu_group as MenuGroup,
  menu_label as MenuLabel,
  menu_separator as MenuSeparator,
  menu_surface as MenuSurface,
};
