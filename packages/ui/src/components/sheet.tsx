"use client";

/**
 * Downcity Sheet 组件组。
 *
 * 关键说明（中文）
 * - 用于侧边配置面板、移动端抽屉和上下文工具层。
 * - 基于 Dialog 实现，提供四向 `side` 语义和抽屉式入场动画。
 * - 与其他弹层共用 modal 颜色契约；正文可通过 dc-container-section 与 dc-container-scroll 独立滚动。
 * - Portal、状态 className、ref、焦点和关闭事件均保留 Base UI 语义。
 */

import { use_surface } from "./surface-provider";
import type * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ container, ...props }: SheetPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <SheetPrimitive.Portal data-slot="sheet-portal" container={container ?? theme_container} {...props} />;
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      className={(modal_state) => cn("dc-modal-backdrop", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: SheetPrimitive.Popup.Props & {
  /** 面板固定于视口的方向，同时决定边界和进入、退出动效。 */
  side?: "top" | "right" | "bottom" | "left";
  /** 是否显示右上角关闭按钮。 */
  showCloseButton?: boolean;
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-surface={use_surface("Dialog")}
        data-side={side}
        className={(modal_state) => cn("dc-modal-surface dc-modal-popup dc-sheet", typeof className === "function" ? className(modal_state) : className)}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            className="dc-modal-close dc-modal-close-position"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        ) : null}
      </SheetPrimitive.Popup>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("dc-modal-header", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("dc-modal-footer dc-sheet-footer", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={(modal_state) => cn("dc-modal-title dc-modal-heading", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={(modal_state) => cn("dc-modal-description dc-modal-copy", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetPortal,
  SheetOverlay,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
