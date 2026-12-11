"use client";

/** Dialog family entry point. Modal primitives and confirmation state live in separate modules. */
import { dialog_alert } from "./alert-dialog";
import { ConfirmDialog } from "./confirm-dialog";
import {
  Dialog as dialog_root, DialogBody, DialogClose, DialogContent, DialogDescription,
  DialogFooter, DialogHeader, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger,
} from "./dialog-parts";

const Dialog = Object.assign(dialog_root, {
  Trigger: DialogTrigger,
  Portal: DialogPortal,
  Overlay: DialogOverlay,
  Close: DialogClose,
  Content: DialogContent,
  Body: DialogBody,
  Header: DialogHeader,
  Footer: DialogFooter,
  Title: DialogTitle,
  Description: DialogDescription,
  Alert: dialog_alert,
  Confirm: ConfirmDialog,
});

export { Dialog };
export type { DialogContentProps, DialogHeaderProps, DialogIconTone, DialogSize } from "./dialog-parts";
