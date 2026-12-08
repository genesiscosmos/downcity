/** Main page column and aligned safe-area header, shared by applications and Powers. */
import { useContext } from "react";
import { cn } from "../../lib/utils";
import type { MainViewProps, MainViewHeaderProps } from "../../types/shell-layout";
import { shell_header_context } from "./shell-context";

/** Main content surface; the outer shell owns its radius and inset. */
export function MainView({ children, className }: MainViewProps) {
  return <div data-surface="base" className={cn("ui-main-view", className)}>{children}</div>;
}

/** Header buttons stay aligned with window controls when the main surface is inset. */
export function MainViewHeader({ title, right_actions, bordered = false, window_drag, left_reserve, right_reserve }: MainViewHeaderProps) {
  const policy = useContext(shell_header_context);
  const is_text_title = typeof title === "string" || typeof title === "number";
  return <header data-surface="base" data-main-view-header="true" data-window-drag={window_drag ?? policy.window_drag ? true : undefined}
    data-bordered={bordered || undefined} className="ui-main-view-header">
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: left_reserve ?? policy.left_reserve }} />
    {title != null ? <div className="ui-main-view-title" data-text-title={is_text_title || undefined}>{title}</div> : null}
    <div className="ui-header-spacer" />
    {right_actions ? <div className="ui-header-actions">{right_actions}</div> : null}
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: right_reserve ?? policy.right_reserve }} />
  </header>;
}

/** Non-scrolling flex column; child viewports own overflow. */
export function MainViewBody({ children, className }: MainViewProps) {
  return <div className={cn("ui-main-view-body", className)}>{children}</div>;
}
