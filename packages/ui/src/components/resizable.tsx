/**
 * Resizable panels preserve library layout constraints, pointer/keyboard resizing and refs.
 * SDK skins follow aria-orientation and data-separator hover/active/disabled states.
 */
"use client";

import { GripVerticalIcon } from "lucide-react";
import * as Primitive from "react-resizable-panels";
import { cn } from "../lib/utils";

function resizable_panel_group({ className: class_name, ...props }: Primitive.GroupProps) {
  return <Primitive.Group data-slot="resizable-panel-group" className={cn("dc-resizable-group", class_name)} {...props} />;
}

function resizable_panel(props: Primitive.PanelProps) {
  return <Primitive.Panel {...props} />;
}

function resizable_handle({ className: class_name, withHandle: with_handle = false, ...props }: Primitive.SeparatorProps & {
  /** Displays a decorative grip without changing the separator hit target or keyboard behavior. */
  withHandle?: boolean;
}) {
  return (
    <Primitive.Separator data-slot="resizable-handle" className={cn("dc-resizable-handle", class_name)} {...props}>
      {with_handle ? <span aria-hidden="true" className="dc-resizable-grip"><GripVerticalIcon className="dc-resizable-grip-icon" /></span> : null}
    </Primitive.Separator>
  );
}

export { resizable_handle as ResizableHandle, resizable_panel as ResizablePanel, resizable_panel_group as ResizablePanelGroup };
