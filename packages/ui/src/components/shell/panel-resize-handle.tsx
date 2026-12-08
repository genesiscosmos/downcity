/** Keyboard and mouse resize control; the uncropped panel host owns positioning. */
import type { PanelResizeHandleProps } from "../../types/shell-layout";
import { use_horizontal_resize } from "./use-horizontal-resize";

/** Full-height, density-aware grab area with no focus ring or focus shadow. */
export function PanelResizeHandle({ side, label, width, min_width, max_width, on_width_change, on_width_commit, resize_context }: PanelResizeHandleProps) {
  const { handle_resize_start, resize_handle_props } = use_horizontal_resize({
    side, resize_context, width,
    min_width: Math.min(min_width, max_width), max_width, on_width_change,
    on_width_commit,
  });
  return <div {...resize_handle_props} aria-label={label} onMouseDown={handle_resize_start}
    data-resize-edge={side} className="ui-panel-resize-handle"><span /></div>;
}
