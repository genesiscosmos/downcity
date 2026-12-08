/** Shared confirmation behavior and host-provided copy; no application locale dependency. */
import type { ReactNode } from "react";

/** Controlled confirmation dialog with an asynchronous action and inline failure feedback. */
export interface ConfirmDialogProps {
  /** Whether the dialog is currently visible. */
  open: boolean;
  /** Update visibility; close requests are ignored while confirmation is pending. */
  set_open(open: boolean): void;
  /** Title identifying the action or its target. */
  title: string;
  /** Optional consequence description; omitted descriptions reserve no space. */
  description?: string;
  /** Confirmation button text when idle. */
  confirm_label: string;
  /** Confirmation button text during execution; defaults to confirm_label. */
  pending_label?: string;
  /** Cancel button text; defaults to Cancel and can be localized by the host. */
  cancel_label?: string;
  /** Accessible close-button label; defaults to Close and can be localized by the host. */
  close_label?: string;
  /** Confirmation operation; thrown/rejected failures remain visible inside the dialog. */
  on_confirm(): Promise<void> | void;
  /** Optional contextual details, such as a target path or blocking reason. */
  children?: ReactNode;
  /** Use warning icon and destructive confirmation colors; defaults to true. */
  destructive?: boolean;
}
