/** Controlled horizontal resizing with frame coalescing, keyboard ranges and stale-gesture cancellation. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { PanelResizeHandleProps } from "../../types/shell-layout";

/** Normalize both keyboard and pointer input against the current host allocation. */
function clamp_width(width: number, min_width: number, max_width: number): number {
  return Math.max(min_width, Math.min(max_width, width));
}

/** The host is the only owner of width; local state describes an active gesture only. */
export function use_horizontal_resize({ side, width, min_width, max_width, on_width_change, on_width_commit, resize_context }: Omit<PanelResizeHandleProps, "label">) {
  const current_width = clamp_width(width, min_width, max_width);
  const [is_resizing, set_is_resizing] = useState(false);
  const options_ref = useRef({ min_width, max_width, on_width_change, on_width_commit });
  options_ref.current = { min_width, max_width, on_width_change, on_width_commit };
  const start_x_ref = useRef(0);
  const start_width_ref = useRef(0);
  const current_width_ref = useRef(current_width);
  const latest_context = useRef(resize_context);
  latest_context.current = resize_context;
  const active_context = useRef(resize_context);

  useEffect(() => {
    if (active_context.current === resize_context) return;
    active_context.current = resize_context;
    set_is_resizing(false);
  }, [resize_context]);

  const handle_resize_start = useCallback((event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    start_x_ref.current = event.clientX;
    start_width_ref.current = current_width;
    current_width_ref.current = current_width;
    set_is_resizing(true);
  }, [current_width]);

  useEffect(() => {
    if (!is_resizing || active_context.current !== resize_context) return;
    const owner_document = document;
    const previous_cursor = owner_document.body.style.cursor;
    const previous_user_select = owner_document.body.style.userSelect;
    const capture_layer = owner_document.createElement("div");
    Object.assign(capture_layer.style, { position: "fixed", inset: "0", zIndex: "2147483647", cursor: "ew-resize" });
    owner_document.body.appendChild(capture_layer);
    owner_document.body.style.cursor = "ew-resize";
    owner_document.body.style.userSelect = "none";

    let frame: number | null = null;
    let finished = false;
    const flush_width = () => {
      frame = null;
      if (latest_context.current !== resize_context) return;
      const limits = options_ref.current;
      current_width_ref.current = clamp_width(current_width_ref.current, limits.min_width, limits.max_width);
      limits.on_width_change(current_width_ref.current);
    };
    const handle_mouse_move = (event: globalThis.MouseEvent) => {
      if (finished || latest_context.current !== resize_context) return;
      const horizontal_delta = event.clientX - start_x_ref.current;
      const limits = options_ref.current;
      current_width_ref.current = clamp_width(start_width_ref.current + (side === "left" ? -horizontal_delta : horizontal_delta), limits.min_width, limits.max_width);
      if (frame === null) frame = requestAnimationFrame(flush_width);
    };
    const handle_mouse_up = () => {
      if (finished) return;
      finished = true;
      if (frame !== null) cancelAnimationFrame(frame);
      flush_width();
      if (latest_context.current === resize_context) options_ref.current.on_width_commit?.(current_width_ref.current);
      set_is_resizing(false);
    };
    owner_document.addEventListener("mousemove", handle_mouse_move);
    owner_document.addEventListener("mouseup", handle_mouse_up);
    window.addEventListener("blur", handle_mouse_up);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      owner_document.removeEventListener("mousemove", handle_mouse_move);
      owner_document.removeEventListener("mouseup", handle_mouse_up);
      window.removeEventListener("blur", handle_mouse_up);
      capture_layer.remove();
      owner_document.body.style.cursor = previous_cursor;
      owner_document.body.style.userSelect = previous_user_select;
    };
  }, [is_resizing, side, resize_context]);

  const handle_resize_key_down = useCallback((event: KeyboardEvent) => {
    const step = event.shiftKey ? 32 : 8;
    const outward = side === "left" ? -step : step;
    let next_width: number | null = null;
    if (event.key === "ArrowLeft") next_width = current_width - outward;
    if (event.key === "ArrowRight") next_width = current_width + outward;
    if (event.key === "Home") next_width = min_width;
    if (event.key === "End") next_width = max_width;
    if (next_width === null) return;
    event.preventDefault();
    const clamped = clamp_width(next_width, min_width, max_width);
    current_width_ref.current = clamped;
    on_width_change(clamped);
    on_width_commit?.(clamped);
  }, [current_width, max_width, min_width, on_width_change, on_width_commit, side]);

  const resize_handle_props = {
    role: "separator" as const,
    tabIndex: 0,
    "aria-orientation": "vertical" as const,
    "aria-valuenow": Math.round(current_width),
    "aria-valuemin": min_width,
    "aria-valuemax": max_width,
    onKeyDown: handle_resize_key_down,
  };
  return { handle_resize_start, resize_handle_props };
}
