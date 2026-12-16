"use client";
/**
 * Downcity AlertDialog 确认对话框。
 * 共享 modal 皮肤与主题 Portal，Base UI 保留警示语义、焦点和关闭约束。
 * 外层 Popup 裁剪圆角，内部正文单独滚动，表单和 ref 继续由 Popup 接收。
 */
import { use_surface } from "./surface-provider";
import { forwardRef } from "react";
import type * as React from "react";
import { AlertDialog as Primitive } from "@base-ui/react/alert-dialog";
import { cn } from "../lib/utils";
import { DialogBody } from "./dialog-parts";
import { Panel, panel_popup_render } from "./panel";
import { use_theme_portal_container } from "./theme-container";
const AlertDialogTrigger = (props: Primitive.Trigger.Props) => <Primitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
const AlertDialogClose = (props: Primitive.Close.Props) => <Primitive.Close data-slot="alert-dialog-close" {...props} />;
const AlertDialogContent = forwardRef<HTMLDivElement, Primitive.Popup.Props>(function alert_dialog_content({ className, children, render, ...props }, ref) {
  const theme_container = use_theme_portal_container();
  return (
    <Primitive.Portal container={theme_container}>
      <Primitive.Backdrop data-slot="alert-dialog-overlay" className="dc-modal-backdrop dc-dialog-backdrop" />
      <Primitive.Viewport className="dc-modal-viewport">
        <Primitive.Popup
          ref={ref}
          render={panel_popup_render("comfortable", render)}
          data-slot="alert-dialog-content"
          data-surface={use_surface("Dialog")}
          className={(modal_state) => cn("dc-dialog-panel dc-modal-surface dc-modal-popup dc-alert-dialog dc-dialog-motion", typeof className === "function" ? className(modal_state) : className)}
          {...props}
        >
          {children}
        </Primitive.Popup>
      </Primitive.Viewport>
    </Primitive.Portal>
  );
});

function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <Panel.Header data-slot="alert-dialog-header" className={cn("dc-alert-dialog-header", className)} {...props} />;
}

/** Optional alert content scrolls independently of the heading and actions. */
function alert_dialog_body(props: React.ComponentProps<"div">) {
  return <DialogBody data-slot="alert-dialog-body" {...props} />;
}

function AlertDialogFooter(props: React.ComponentProps<"div">) {
  return <Panel.Footer data-slot="alert-dialog-footer" {...props} />;
}

function AlertDialogTitle({ className, ...props }: Primitive.Title.Props) {
  return <Primitive.Title data-slot="alert-dialog-title" className={(modal_state) => cn("dc-modal-title", typeof className === "function" ? className(modal_state) : className)} {...props} />;
}

function AlertDialogDescription({ className, ...props }: Primitive.Description.Props) {
  return <Primitive.Description data-slot="alert-dialog-description" className={(modal_state) => cn("dc-modal-description", typeof className === "function" ? className(modal_state) : className)} {...props} />;
}
export const dialog_alert = Object.assign((props: Primitive.Root.Props) => <Primitive.Root {...props} />, {
  Trigger: AlertDialogTrigger,
  Close: AlertDialogClose,
  Content: AlertDialogContent,
  Header: AlertDialogHeader,
  Body: alert_dialog_body,
  Footer: AlertDialogFooter,
  Title: AlertDialogTitle,
  Description: AlertDialogDescription,
});
