"use client";

/**
 * Downcity Dialog 组件组。
 *
 * 关键说明（中文）
 * - 用于确认、编辑、详情查看等需要阻断上下文的弹窗场景。
 * - 默认提供统一遮罩、容器、标题区与关闭按钮样式，颜色只消费 modal 契约。
 * - Popup 裁剪圆角，正文可使用 dc-modal-scroll 建立独立滚动区域。
 * - 保留 Base UI 的状态 className、render、ref 和焦点生命周期。
 */

import type * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";

function Dialog(props: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger(props: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ container, ...props }: DialogPrimitive.Portal.Props) {
  const theme_container = use_theme_portal_container();
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={container ?? theme_container} {...props} />;
}

function DialogClose(props: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={(modal_state) => cn("dc-modal-backdrop dc-dialog-backdrop", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  /** 是否显示右上角关闭按钮；Base UI 继续负责焦点恢复与关闭事件。 */
  showCloseButton?: boolean;
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-surface="floating"
        className={(modal_state) => cn("dc-modal-surface dc-modal-popup dc-dialog dc-dialog-motion", typeof className === "function" ? className(modal_state) : className)}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="dc-modal-close dc-modal-close-position"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("dc-modal-header dc-dialog-header", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("dc-modal-footer", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={(modal_state) => cn("dc-modal-title dc-modal-heading", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={(modal_state) => cn("dc-modal-description dc-modal-copy", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
