/** Stable sidebar header/body/footer and optional rail; applications own navigation and portals. */
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { cn } from "../lib/utils";
import type { DowncitySidebarLayoutProps } from "../types/components";

/** Header placement changes by grid coordinates without remounting content. */
export function SidebarLayout({ header, children, footer, className, navigation, navigation_width = "3rem", navigation_in_hidden = false, navigation_only = false, mode = "top",
  header_height, header_controls, window_actions, header_start, header_actions, header_content_ref, header_actions_ref, header_inset = "0px",
  business_header = false, business_header_full_height = false, body_scroll = true, window_drag = false,
  navigation_variant = "plain",
}: DowncitySidebarLayoutProps) {
  const sidebar_ref = useRef<HTMLElement>(null);
  const detached_header = mode !== "top";
  const show_navigation = Boolean(navigation) && (mode === "left" || mode === "hidden" && navigation_in_hidden);
  const only_navigation = show_navigation && navigation_only;
  useLayoutEffect(() => {
    const sidebar = sidebar_ref.current;
    if (!navigation_only || !sidebar || !(document.activeElement instanceof HTMLElement)
      || !document.activeElement.closest(".ui-sidebar-directory, .ui-sidebar-split-actions")) return;
    const target = sidebar.querySelector<HTMLButtonElement>(".ui-sidebar-rail [data-active='true'] > button")
      ?? sidebar.querySelector<HTMLButtonElement>(".ui-sidebar-rail [data-sidebar-item] > button");
    target?.focus({ preventScroll: true });
  }, [navigation_only]);
  const separate_business_header = detached_header && business_header && Boolean(header_start);
  // The split panel composition keeps the rail, window row and portal hosts mounted while
  // switching directly between the full resource list and the compact rail + independent raised directory.
  if (mode === "hidden" && show_navigation && navigation_variant === "panel") return <aside
    ref={sidebar_ref} data-surface="subtle" data-surface-variant="sidebar" data-navigation-only={only_navigation}
    className={cn("ui-sidebar-layout ui-sidebar-split", className)} style={{
      "--sidebar-navigation-width": `min(${navigation_width}, 50%)`,
      "--sidebar-header-inset": header_inset,
    } as CSSProperties}>
    <div className="ui-sidebar-window-header ui-sidebar-split-window" data-window-drag={window_drag || undefined}>
      {header_controls ? <div className="ui-sidebar-window-controls">{header_controls}</div> : null}
      {window_actions ? <div className="ui-sidebar-window-actions">{window_actions}</div> : null}
    </div>
    <div className="ui-sidebar-rail">{navigation}</div>
    <div className="ui-sidebar-directory" inert={only_navigation} aria-hidden={only_navigation}>
      <div data-surface="raised" className="ui-sidebar-directory-inner">
        <div className="ui-sidebar-window-header ui-sidebar-directory-title" data-window-drag={window_drag || undefined}>
          <div className="ui-sidebar-header-start" data-sidebar-header-start="true">{header_start}</div>
        </div>
        <div ref={header_content_ref} data-sidebar-header-content-host="true" className="ui-sidebar-header-content">{header}</div>
        <div data-sidebar-workspace="true" className="ui-sidebar-body" data-scroll={body_scroll || undefined}>
          <div className="ui-sidebar-directory-content">{children}</div>
        </div>
        <div className="ui-sidebar-footer">{footer}</div>
      </div>
    </div>
    {/* Business actions use their own host; persistent window actions stay in the window row. */}
    <div className="ui-sidebar-window-header ui-sidebar-header-actions ui-sidebar-split-actions" data-surface="raised" inert={only_navigation} aria-hidden={only_navigation || undefined}>
      <div ref={header_actions_ref} data-sidebar-header-actions-host="true" className="ui-sidebar-action-host">{header_actions}</div>
    </div>
  </aside>;
  return <aside data-surface="subtle" data-surface-variant="sidebar" className={cn("ui-sidebar-layout", className)} style={{
    gridTemplateColumns: only_navigation ? "minmax(0, 1fr) 0px 0px" : `${show_navigation ? `min(${navigation_width}, 50%)` : "0px"} minmax(0, 1fr) auto`,
    gridTemplateRows: separate_business_header ? "var(--shell-header-height, 2.5rem) auto auto minmax(0, 1fr) auto" : detached_header ? "var(--shell-header-height, 2.5rem) auto minmax(0, 1fr) auto" : `${header_height ?? "auto"} minmax(0, 1fr) auto`,
  }}>
    <div ref={header_content_ref} data-sidebar-header-content-host="true" className="ui-sidebar-header-content" inert={only_navigation} style={{
      display: only_navigation ? "none" : undefined,
      gridColumn: separate_business_header || detached_header && !business_header ? "2 / -1" : "2", gridRow: separate_business_header ? "3" : detached_header ? "2" : "1",
    }}>{header}</div>
    {header_controls || business_header && window_actions ? <div data-sidebar-header-controls="true" className="ui-sidebar-window-header" data-window-drag={window_drag || undefined} style={{ gridColumn: "1 / -1", gridRow: "1", paddingInlineStart: `min(100%, ${header_inset})`, paddingInlineEnd: "var(--surface-container-inset, 0.75rem)" }}>
      {header_controls ? <div className="ui-sidebar-window-controls">{header_controls}</div> : null}
      {business_header && window_actions ? <div className="ui-sidebar-window-actions">{window_actions}</div> : null}
    </div> : null}
    <div className="ui-sidebar-window-header ui-sidebar-header-actions" data-window-drag={window_drag && (!business_header || separate_business_header) || undefined} style={{
      gridColumn: separate_business_header ? "2 / -1" : business_header ? "3" : detached_header ? "1 / -1" : "3", gridRow: business_header ? "2" : "1",
      paddingInlineStart: separate_business_header ? "var(--surface-container-inset, 0.25rem)" : detached_header && !business_header ? `min(100%, ${header_inset})` : undefined,
      height: business_header && business_header_full_height ? "var(--shell-header-height, 2.5rem)" : undefined,
      paddingInlineEnd: header_start || window_actions && !business_header ? "var(--surface-container-inset, 0.75rem)" : undefined,
    }}><div className="ui-sidebar-header-start" data-sidebar-header-start="true" style={{ display: header_start ? undefined : "none" }}>{header_start}</div><div ref={header_actions_ref} data-sidebar-header-actions-host="true" className="ui-sidebar-action-host">{header_actions}</div>{!business_header && window_actions ? <div className="ui-sidebar-window-actions">{window_actions}</div> : null}</div>
    <div className="ui-sidebar-rail" inert={!show_navigation} aria-hidden={!show_navigation} style={{ display: "flex", flexDirection: "column", gridColumn: "1", gridRow: separate_business_header ? "2 / 6" : detached_header ? "2 / 5" : "2 / 4" }}>{navigation}</div>
    <div data-sidebar-workspace="true" className="ui-sidebar-body" inert={only_navigation} data-scroll={body_scroll || undefined} style={{ display: only_navigation ? "none" : undefined, gridColumn: "2 / -1", gridRow: separate_business_header ? "4" : detached_header ? "3" : "2" }}>{children}</div>
    <div className="ui-sidebar-footer" inert={only_navigation} style={{ display: only_navigation ? "none" : undefined, gridColumn: "2 / -1", gridRow: separate_business_header ? "5" : detached_header ? "4" : "3" }}>{footer}</div>
  </aside>;
}
