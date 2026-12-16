/** Sidebar frame with stable header slots and an optional rail in left mode. */
import { use_surface } from "./surface-provider";
import { cn } from "../lib/utils";
import type { LayoutSidebarProps } from "../types/layout";

/** Applications choose the active page and may portal filters and actions into the header. */
export function SidebarLayout({ "data-surface": surface, header, children, footer, className, navigation, navigation_width = "3rem", mode = "top",
  header_height, header_controls, header_start, header_actions, header_content_ref, header_actions_ref, header_inset = "0px",
  body_ref, body_scroll = true, window_drag = false,
}: LayoutSidebarProps) {
  const detached_header = mode !== "top";
  const show_navigation = mode === "left" && Boolean(navigation);
  const content_column = show_navigation ? 2 : 1;
  const header_content = <div ref={header_content_ref} data-sidebar-header-content-host="true"
    className="ui-sidebar-header-content" style={detached_header ? { gridColumn: content_column, gridRow: 2 } : undefined}>{header}</div>;
  const has_header_actions = Boolean(header_actions || header_actions_ref);
  return <aside data-surface={use_surface("Sidebar", surface)} className={cn("ui-sidebar-layout", className)} style={{
    gridTemplateColumns: show_navigation ? `min(${navigation_width}, 50%) minmax(0, 1fr)` : "minmax(0, 1fr)",
    gridTemplateRows: detached_header ? `${header_height ?? "var(--shell-header-height, 2.5rem)"} auto minmax(0, 1fr) auto` : `${header_height ?? "auto"} minmax(0, 1fr) auto`,
  }}>
    <div className="ui-sidebar-window-header" data-window-drag={window_drag || undefined} style={{
      gridColumn: "1 / -1", gridRow: 1,
      paddingInlineStart: header_inset === "0px" ? undefined : `min(100%, ${header_inset})`,
      paddingInlineEnd: has_header_actions ? "var(--surface-container-inset, 0.75rem)" : undefined,
    }}>
      {header_controls ? <div className="ui-sidebar-window-controls">{header_controls}</div> : null}
      {header_start ? <div className="ui-sidebar-header-start" data-sidebar-header-start="true">{header_start}</div> : null}
      {detached_header ? null : header_content}
      {has_header_actions ? <div ref={header_actions_ref} data-sidebar-header-actions-host="true" className="ui-sidebar-action-host">{header_actions}</div> : null}
    </div>
    {detached_header ? header_content : null}
    {show_navigation ? <div className="ui-sidebar-rail" style={{ gridColumn: 1, gridRow: "2 / 5" }}>{navigation}</div> : null}
    <div ref={body_ref} data-sidebar-workspace="true" className="ui-sidebar-body" data-scroll={body_scroll || undefined}
      style={{ gridColumn: content_column, gridRow: detached_header ? 3 : 2 }}>{children}</div>
    {footer ? <div className="ui-sidebar-footer" style={{ gridColumn: content_column, gridRow: detached_header ? 4 : 3 }}>{footer}</div> : null}
  </aside>;
}
