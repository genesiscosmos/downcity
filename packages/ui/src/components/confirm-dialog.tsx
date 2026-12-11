/**
 * Shared confirmation dialog. SDK owns pending/error state, layout and action sizing;
 * hosts supply the operation and localized labels. Pending work prevents every close path.
 */
import { useRef, useState } from "react";
import { TbAlertTriangle } from "react-icons/tb";
import type { ConfirmDialogProps } from "../types/confirm-dialog";
import { Button } from "./button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog-parts";

function confirm_dialog({
  open, set_open, title, description, confirm_label, pending_label,
  cancel_label = "Cancel", close_label = "Close", on_confirm, children, destructive = true,
}: ConfirmDialogProps) {
  const [pending, set_pending] = useState(false);
  const [error, set_error] = useState("");
  // A ref closes the interval before React commits disabled buttons after a click.
  const pending_ref = useRef(false);

  const confirm = async () => {
    if (pending_ref.current) return;
    pending_ref.current = true;
    set_pending(true);
    set_error("");
    try {
      await on_confirm();
      set_open(false);
    } catch (reason) {
      set_error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      pending_ref.current = false;
      set_pending(false);
    }
  };

  return <Dialog open={open} onOpenChange={(next_open) => { if (!pending_ref.current) set_open(next_open); }}>
    <DialogContent size="sm" close_label={close_label}>
      <DialogHeader icon={destructive ? <TbAlertTriangle /> : undefined} icon_tone={destructive ? "danger" : "neutral"}>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      {/* An empty body must not reserve space between the title and actions. */}
      {children || error
        ? <DialogBody className="text-xs">
          {error ? <div role="alert" className="dc-form-error whitespace-pre-wrap break-words">{error}</div> : <div className="dc-modal-description">{children}</div>}
        </DialogBody>
        : null}
      <DialogFooter>
        <Button size="action" disabled={pending} onClick={() => { if (!pending_ref.current) set_open(false); }}>{cancel_label}</Button>
        <Button size="action" variant={destructive ? "destructive-solid" : "primary"} disabled={pending} onClick={() => void confirm()}>{pending && pending_label ? pending_label : confirm_label}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export { confirm_dialog as ConfirmDialog };
