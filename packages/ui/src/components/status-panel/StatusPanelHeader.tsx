"use client";
import type { StatusPanelHeaderProps } from "../../types/status-panel";
/** StatusPanel 分类共用的 Header：统一高度、文字与留白，分类操作位于右侧且不随内容滚动。 */

/** Queue、Interaction、Sessions 的统一顶部行。 */
export function StatusPanelHeader({ title, source, actions, hide_title }: StatusPanelHeaderProps) {
  if (hide_title && !source && !actions) return null;
  return <header className="status-panel-header flex min-h-(--ui-control-height-32) min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 text-2xs">
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {hide_title ? null : <span className="shrink-0">{title}</span>}
      {source ? <div className="status-panel-source min-w-0 truncate">{source}</div> : null}
    </div>
    {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
  </header>;
}
