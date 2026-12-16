"use client";

/**
 * Downcity Dialog 组件组。
 *
 * 关键说明（中文）
 * - 用于确认、编辑、详情查看等需要阻断上下文的弹窗场景。
 * - 默认提供统一遮罩、容器、标题区与关闭按钮样式，颜色只消费 modal 契约。
 * - Popup 裁剪圆角，Dialog.Body 在共享分区内独立滚动。
 * - 保留 Base UI 的状态 className、render、ref 和焦点生命周期。
 */

import { use_surface } from "./surface-provider";
import { forwardRef } from "react";
import type * as React from "react";

/** 弹窗宽度由 SDK 明确管理，业务只选择档位。 */
export type DialogSize = "sm" | "md" | "lg" | "fullscreen";
/** 头部语义图标色调。 */
export type DialogIconTone = "neutral" | "danger";
/** 弹窗表面与关闭行为，保留 Base UI 的焦点和原生事件。 */
export interface DialogContentProps extends DialogPrimitive.Popup.Props {
  /** 关闭按钮可访问名称，由宿主提供本地化文案。 */
  close_label?: string;
  /** 是否隐藏右上角关闭入口。 */
  hide_close?: boolean;
  /** 是否显示关闭入口；用于组合不含默认关闭动作的弹层。 */
  showCloseButton?: boolean;
  /** 内容宽度规格，默认 md。 */
  size?: DialogSize;
}
/** 带可选语义图标的标准头部。 */
export interface DialogHeaderProps extends React.ComponentProps<"div"> {
  /** 头部装饰图标；省略时不保留空槽。 */
  icon?: React.ReactNode;
  /** 图标语义颜色，默认 neutral。 */
  icon_tone?: DialogIconTone;
}
const dialog_sizes: Record<DialogSize, string> = {
  sm: "w-(--ui-dialog-width-sm)",
  md: "w-(--ui-dialog-width-md)",
  lg: "w-(--ui-dialog-width-lg)",
  fullscreen: "h-[min(52rem,calc(100vh-2rem))] w-[min(72rem,calc(100vw-2rem))]",
};
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { Panel, panel_popup_render } from "./panel";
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

const DialogContent = forwardRef<HTMLDivElement, DialogContentProps>(function dialog_content({
  className,
  children,
  showCloseButton = true,
  hide_close = false,
  close_label = "Close",
  size = "md",
  render,
  ...props
}, ref) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        ref={ref}
        render={panel_popup_render("comfortable", render)}
        data-slot="dialog-content"
        data-close-button={showCloseButton && !hide_close || undefined}
        data-surface={use_surface("Dialog")}
        className={(modal_state) => cn("dc-dialog-panel dc-modal-surface dc-dialog-motion fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2", dialog_sizes[size], typeof className === "function" ? className(modal_state) : className)}
        {...props}
      >
        {children}
        {showCloseButton && !hide_close ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="dc-modal-close absolute end-(--ui-dialog-inset) top-(--ui-dialog-inset) size-(--ui-control-height-24) p-0 [&_svg]:size-3.5"
            aria-label={close_label}
          >
            <XIcon />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
});

function DialogHeader({ className, icon, icon_tone = "neutral", children, ...props }: DialogHeaderProps) {
  return <Panel.Header data-slot="dialog-header" className={cn("flex items-start gap-3", className)} {...props}>
    {icon ? <div aria-hidden="true" data-tone={icon_tone} className="dc-modal-icon flex size-(--ui-media-size-36) shrink-0 items-center justify-center rounded-item [&_svg]:size-4.5">{icon}</div> : null}
    <div className="min-w-0 flex-1">{children}</div>
  </Panel.Header>;
}

/** 弹窗唯一正文滚动层；外表面裁剪圆角。 */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <Panel.Body scroll data-slot="dialog-body" className={cn("flex flex-col", className)} {...props} />;
}

function DialogFooter(props: React.ComponentProps<"div">) {
  return <Panel.Footer data-slot="dialog-footer" {...props} />;
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={(modal_state) => cn("dc-modal-title", typeof className === "function" ? className(modal_state) : className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={(modal_state) => cn("dc-modal-description", typeof className === "function" ? className(modal_state) : className)}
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
  DialogBody,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
