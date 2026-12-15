/**
 * SidebarItem 身份图块。行首槽决定布局与状态标记的位置，内部图块单独裁切；
 * 头像可以铺满图块，资源和紧凑图标共用居中的 16px 字形。
 */
import { cn } from "../lib/utils";
import type { SidebarLeadingProps } from "../types/sidebar-item";
import { SIDEBAR_LEADING_AVATAR, SIDEBAR_LEADING_ICON, sidebar_leading_class_name } from "../lib/sidebar-row";

export function SidebarLeading({ children, shape = "avatar", indicator, interactive = false, class_name }: SidebarLeadingProps) {
  const width = shape === "icon" ? SIDEBAR_LEADING_ICON : SIDEBAR_LEADING_AVATAR;
  return <span
    aria-hidden={interactive ? undefined : true}
    data-sidebar-leading={shape}
    className={cn(sidebar_leading_class_name(width), indicator != null && "relative", class_name)}
  >
    <span className="ui-sidebar-leading-tile">
      {shape === "avatar" ? children : <span className="ui-sidebar-leading-glyph">{children}</span>}
    </span>
    {indicator != null ? <span className="ui-sidebar-leading-indicator">{indicator}</span> : null}
  </span>;
}
