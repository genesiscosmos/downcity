/** 侧栏行首：图标、真实头像或带主题圆底的资源图标；状态标记独立于字形。 */

import { cn } from "../lib/utils";
import type { SidebarLeadingProps } from "../types/sidebar-item";
import { SIDEBAR_LEADING_ICON, sidebar_avatar_slot_class_name, sidebar_leading_class_name } from "../lib/sidebar-row";

/**
 * 渲染行首节点。
 *
 * 形状由调用点声明（`shape`），资源圆底沿用头像槽宽，字形单独限为 16px：
 *
 * | 形状 | 槽 | 内容 |
 * | --- | --- | --- |
 * | `icon` | 16 | 单个图标 |
 * | `avatar` | 32 | 头像 |
 * | `circle` | 32 | 主题圆底中的 16px 图标 |
 */
export function SidebarLeading({ children, shape = "avatar", indicator, interactive = false, class_name }: SidebarLeadingProps) {
  return <span
    aria-hidden={interactive ? undefined : true}
    className={cn(shape === "icon" ? sidebar_leading_class_name(SIDEBAR_LEADING_ICON) : sidebar_avatar_slot_class_name,
      shape === "circle" && "ui-sidebar-leading-circle", indicator != null && "relative", class_name)}
  >
    {shape === "circle" ? <span className="ui-sidebar-leading-glyph">{children}</span> : children}
    {indicator != null ? <span className="ui-sidebar-leading-indicator">{indicator}</span> : null}
  </span>;
}
