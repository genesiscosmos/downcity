/** Auxiliary panel header/body composition, without a tab state machine. */
import { useContext } from "react";
import { cn } from "../../lib/utils";
import type { BayBarLayoutProps } from "../../types/shell-layout";
import { shell_header_context } from "./shell-context";

/** Tabs and actions share a fixed header; content fills the remaining space. */
export function BayBarLayout({ header, tabs, actions, actions_ref, children, header_end_reserve = "2.25rem", window_drag, className }: BayBarLayoutProps) {
  const policy = useContext(shell_header_context);
  return <div className={cn("ui-baybar-layout", className)}>
    {header ?? <header data-baybar-header="true" className="ui-baybar-header" data-window-drag={window_drag ?? policy.window_drag ? true : undefined} style={{ paddingInlineEnd: header_end_reserve }}>
      {tabs}
      <div ref={actions_ref} className="ui-baybar-actions">{actions}</div>
    </header>}
    <div className="ui-main-view-body">{children}</div>
  </div>;
}
