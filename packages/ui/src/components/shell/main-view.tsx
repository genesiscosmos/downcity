/** Main page column and aligned safe-area header, shared by applications and Blocks. */
import { use_surface } from "../surface-provider";
import { useContext } from "react";
import { cn } from "../../lib/utils";
import type { LayoutMainProps, LayoutHeaderProps } from "../../types/layout";
import { shell_header_context } from "./shell-context";

/** 主视图可指定任意表面；外层 Shell 统一持有边框、圆角与留白。 */
export function MainView({ children, className, "data-surface": surface }: LayoutMainProps) {
  return <div data-surface={use_surface("MainView", surface)} className={cn("ui-main-view", className)}>{children}</div>;
}

/** Header buttons stay aligned with window controls when the main surface is inset. */
export function MainViewHeader({ title, right_actions, bordered = false, window_drag, left_reserve, right_reserve }: LayoutHeaderProps) {
  const policy = useContext(shell_header_context);
  const is_text_title = typeof title === "string" || typeof title === "number";
  return <header data-main-view-header="true" data-window-drag={window_drag ?? policy.window_drag ? true : undefined}
    data-bordered={bordered || undefined} className="ui-main-view-header">
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: left_reserve ?? policy.left_reserve }} />
    {title != null ? <div className="ui-main-view-title" data-text-title={is_text_title || undefined}>{title}</div> : null}
    <div className="ui-header-spacer" />
    {right_actions ? <div className="ui-header-actions">{right_actions}</div> : null}
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: right_reserve ?? policy.right_reserve }} />
  </header>;
}

/** Non-scrolling flex column; child viewports own overflow. */
export function MainViewBody({ children, className, "data-surface": surface }: LayoutMainProps) {
  return <div data-surface={surface} className={cn("ui-main-view-body", className)}>{children}</div>;
}
