"use client";
/**
 * Downcity Drawer 移动端抽屉。
 * 与 Dialog 共用 modal 契约和主题 Portal；Base UI 拥有焦点、手势和 snap point。
 * 外层裁剪圆角，内部正文滚动，保留 Popup 的 render、ref 和状态 className。
 */
import type * as React from "react";
import { Drawer as Primitive } from "@base-ui/react/drawer";
import { cn } from "../lib/utils";
import { use_theme_portal_container } from "./theme-container";
const Drawer = Primitive.Root;
const DrawerTrigger = (props: Primitive.Trigger.Props) => <Primitive.Trigger data-slot="drawer-trigger" {...props} />;
const DrawerClose = (props: Primitive.Close.Props) => <Primitive.Close data-slot="drawer-close" {...props} />;
function DrawerContent({ className, children, ...props }: Primitive.Popup.Props) {
  const theme_container = use_theme_portal_container();
  return (
    <Primitive.Portal container={theme_container}>
      <Primitive.Backdrop data-slot="drawer-overlay" className="dc-modal-backdrop" />
      <Primitive.Viewport className="dc-modal-viewport dc-drawer-viewport">
        <Primitive.Popup
          data-slot="drawer-content"
          data-surface="floating"
          className={(modal_state) => cn("dc-modal-surface dc-modal-popup dc-drawer", typeof className === "function" ? className(modal_state) : className)}
          {...props}
        >
          <div className="dc-modal-scroll dc-modal-padded-body">{children}</div>
        </Primitive.Popup>
      </Primitive.Viewport>
    </Primitive.Portal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-header" className={cn("dc-drawer-header", className)} {...props} />;
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-footer" className={cn("dc-drawer-footer", className)} {...props} />;
}

function DrawerTitle({ className, ...props }: Primitive.Title.Props) {
  return <Primitive.Title data-slot="drawer-title" className={(modal_state) => cn("dc-modal-title dc-modal-heading", typeof className === "function" ? className(modal_state) : className)} {...props} />;
}

function DrawerDescription({ className, ...props }: Primitive.Description.Props) {
  return <Primitive.Description data-slot="drawer-description" className={(modal_state) => cn("dc-modal-description dc-modal-copy", typeof className === "function" ? className(modal_state) : className)} {...props} />;
}
export { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger };
