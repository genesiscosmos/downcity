/** Stable shell grid: slot identity never depends on navigation placement. */
import { use_surface } from "../surface-provider";
import { forwardRef, useMemo, type CSSProperties } from "react";
import { cn } from "../../lib/utils";
import type { LayoutProps } from "../../types/layout";
import { shell_header_context } from "./shell-context";

/** Host geometry enters through props; only CSS placement changes between modes. */
export const ShellLayout = forwardRef<HTMLDivElement, Omit<LayoutProps, "ref">>(function ShellLayout({
  mode, navigation, sidebar, children, baybar, controls, navigation_width = "3rem",
  navigation_start_reserve = "0px", navigation_end_reserve = "0px",
  main_min_width = 0, workspace_padding = "0.3125rem", main_radius = "0.75rem",
  header_height = "2.5rem", header_left_reserve, header_right_reserve, window_drag = false, className,
}, ref) {
  const navigation_surface = use_surface("Sidebar");
  const main_surface = use_surface("MainView");
  const header_policy = useMemo(() => ({ window_drag, left_reserve: header_left_reserve, right_reserve: header_right_reserve }), [window_drag, header_left_reserve, header_right_reserve]);
  return <shell_header_context.Provider value={header_policy}>
    <div ref={ref} data-shell-row="true" data-shell-layout={mode} data-window-drag={window_drag || undefined}
      className={cn("ui-shell-layout", className)} style={{
        "--shell-header-height": header_height, "--shell-workspace-padding": workspace_padding,
        "--shell-navigation-start-reserve": navigation_start_reserve, "--shell-navigation-end-reserve": navigation_end_reserve, "--shell-navigation-width": typeof navigation_width === "number" ? `${navigation_width}px` : navigation_width,
      } as CSSProperties}>
      <div data-shell-workspace="true" className="ui-shell-workspace">
        <div data-shell-navigation-slot="true" data-shell-navigation="true" data-surface={navigation_surface} className="ui-shell-navigation" inert={mode === "hidden"} aria-hidden={mode === "hidden"}>{navigation}</div>
        <div data-shell-workspace-body="true" data-shell-workspace-padding="true" className="ui-shell-workspace-body">
          {sidebar}
          <main data-shell-mainview="true" data-shell-workspace-surface="true" data-surface={main_surface} className="ui-shell-main" style={{ minWidth: main_min_width, "--shell-main-radius": main_radius } as CSSProperties}>
            <div data-shell-header-fallback="true" aria-hidden="true" className="ui-shell-header-fallback" />
            {children}
          </main>
        </div>
      </div>
      {baybar}
      {controls}
    </div>
  </shell_header_context.Provider>;
});
