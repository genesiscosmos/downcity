/** Stable sidebar header/body/footer and optional rail; applications own navigation and portals. */
import { cn } from "../lib/utils";
import type { DowncitySidebarLayoutProps } from "../types/components";

/** Header placement changes by grid coordinates without remounting content. */
export function SidebarLayout({ header, children, footer, className, navigation, navigation_width = "3rem", mode = "top",
  header_height, header_controls, header_actions, header_content_ref, header_actions_ref, header_inset = "0px",
  business_header = false, business_header_full_height = false, body_scroll = true, window_drag = false,
}: DowncitySidebarLayoutProps) {
  const detached_header = mode !== "top";
  return <aside data-surface="subtle" data-surface-variant="sidebar" className={cn("ui-sidebar-layout", className)} style={{
    gridTemplateColumns: `${mode === "left" && navigation ? `min(${navigation_width}, 50%)` : "0px"} minmax(0, 1fr) auto`,
    gridTemplateRows: detached_header ? "var(--shell-header-height, 2.5rem) auto minmax(0, 1fr) auto" : `${header_height ?? "auto"} minmax(0, 1fr) auto`,
  }}>
    <div ref={header_content_ref} data-sidebar-header-content-host="true" className="ui-sidebar-header-content" style={{
      gridColumn: detached_header && !business_header ? "2 / -1" : "2", gridRow: detached_header ? "2" : "1",
    }}>{header}</div>
    {header_controls ? <div data-sidebar-header-controls="true" className="ui-sidebar-window-header" data-window-drag={window_drag || undefined} style={{ gridColumn: "1 / -1", gridRow: "1", paddingInlineStart: `min(100%, ${header_inset})`, paddingInlineEnd: "var(--surface-container-inset, 0.75rem)" }}>
      <div className="ui-sidebar-window-controls">{header_controls}</div>
    </div> : null}
    <div className="ui-sidebar-window-header ui-sidebar-header-actions" data-window-drag={!business_header && window_drag || undefined} style={{
      gridColumn: business_header ? "3" : detached_header ? "1 / -1" : "3", gridRow: business_header ? "2" : "1",
      height: business_header && business_header_full_height ? "var(--shell-header-height, 2.5rem)" : undefined,
      paddingInlineStart: detached_header && !business_header ? `min(100%, ${header_inset})` : undefined,
    }}><div ref={header_actions_ref} data-sidebar-header-actions-host="true" className="ui-sidebar-action-host">{header_actions}</div></div>
    <div className="ui-sidebar-rail" inert={mode !== "left"} aria-hidden={mode !== "left"} style={{ gridColumn: "1", gridRow: detached_header ? "2 / 5" : "2 / 4" }}>{navigation}</div>
    <div data-sidebar-workspace="true" className="ui-sidebar-body" data-scroll={body_scroll || undefined} style={{ gridColumn: "2 / -1", gridRow: detached_header ? "3" : "2" }}>{children}</div>
    <div className="ui-sidebar-footer" style={{ gridColumn: "2 / -1", gridRow: detached_header ? "4" : "3" }}>{footer}</div>
  </aside>;
}
