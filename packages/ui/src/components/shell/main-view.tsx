/** Main page column and aligned safe-area header, shared by applications and Powers. */
import { createContext, useContext, useLayoutEffect, useState, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PanelResizeHandle } from "./panel-resize-handle";
import { cn } from "../../lib/utils";
import type { MainViewProps, MainViewHeaderProps } from "../../types/shell-layout";
import { shell_header_context } from "./shell-context";

/** 与业务侧栏共用 raised 表面；外层 Shell 统一持有边框、圆角与留白。 */
export function MainView({ children, className }: MainViewProps) {
  return <div data-surface="raised" className={cn("ui-main-view", className)}>{children}</div>;
}

/** Header buttons stay aligned with window controls when the main surface is inset. */
export function MainViewHeader({ title, right_actions, bordered = false, window_drag, left_reserve, right_reserve }: MainViewHeaderProps) {
  const policy = useContext(shell_header_context);
  const is_text_title = typeof title === "string" || typeof title === "number";
  const slot = useContext(header_slot);
  const header = <header data-surface="raised" data-main-view-header="true" data-window-drag={window_drag ?? policy.window_drag ? true : undefined}
    data-bordered={bordered || undefined} className="ui-main-view-header">
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: left_reserve ?? policy.left_reserve }} />
    {slot?.control}
    {title != null ? <div className="ui-main-view-title" data-text-title={is_text_title || undefined}>{title}</div> : null}
    <div className="ui-header-spacer" />
    {right_actions ? <div className="ui-header-actions">{right_actions}</div> : null}
    <span aria-hidden="true" className="ui-header-reserve" style={{ width: right_reserve ?? policy.right_reserve }} />
  </header>;
  return slot ? slot.host && createPortal(header, slot.host) : header;
}

/** Non-scrolling flex column; child viewports own overflow. */
export function MainViewBody({ children, className }: MainViewProps) {
  return <div className={cn("ui-main-view-body", className)}>{children}</div>;
}

/** A routed page keeps ownership of its header while the navigation stays mounted across routes. */
interface HeaderSlot {
  /** Destination above both columns, available after the first layout commit. */
  host: HTMLDivElement | null;
  /** Host-provided control placed after the native window safe area. */
  control?: ReactNode;
}
const header_slot = createContext<HeaderSlot | null>(null);

/** Controlled navigation inside the main surface, independent of the shell panels. */
export interface MainViewNavigationProps {
  /** Routed page containing a MainViewHeader and its content. */
  children: ReactNode;
  /** Optional directory shown beside the page body. */
  navigation?: ReactNode;
  /** Accessible name for the directory landmark. */
  label: string;
  /** Localized name of the keyboard and pointer resize handle. */
  resize_label: string;
  /** Button to reveal or hide the directory in the page header. */
  control?: ReactNode;
  /** Keep the directory mounted but out of layout and keyboard navigation. */
  collapsed: boolean;
  /** Preferred width in CSS pixels, preserved when the available space shrinks. */
  width: number;
  /** Preferred minimum width in CSS pixels, capped at half of the available body. */
  min_width: number;
  /** Upper bound in CSS pixels before applying the body width constraint. */
  max_width: number;
  /** Receive the live width while dragging or using the keyboard. */
  on_width_change(width: number): void;
  /** Persist a user-selected width after resizing. */
  on_width_commit(width: number): void;
}

/** Keep the header full width without moving or remounting the routed body on collapse. */
export function MainViewNavigation({ children, navigation, label, resize_label, control, collapsed,
  width, min_width, max_width, on_width_change, on_width_commit }: MainViewNavigationProps) {
  const [host, set_host] = useState<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [available, set_available] = useState(0);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => set_available(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const maximum = Math.min(max_width, Math.floor(available / 2));
  const actual = Math.min(maximum, Math.max(min_width, width));
  return <div className="ui-main-view" data-surface="raised">
    <div ref={set_host} className="ui-main-navigation-header" />
    <div ref={body} className="ui-main-navigation-row">
      {navigation ? <nav aria-label={label} className="ui-main-navigation" hidden={collapsed} style={{ width: actual }}>
        {navigation}
        {!collapsed && <PanelResizeHandle side="right" label={resize_label} width={actual} min_width={Math.min(min_width, maximum)}
          max_width={maximum} resize_context={String(available)} on_width_change={on_width_change} on_width_commit={on_width_commit} />}
      </nav> : null}
      <div className="ui-main-view-body">
        <header_slot.Provider value={{ host, control }}>{children}</header_slot.Provider>
      </div>
    </div>
  </div>;
}
