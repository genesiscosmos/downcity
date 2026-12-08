/** 侧栏行首：图标或头像。 */

import { cn } from "../lib/utils";
import type { SidebarLeadingProps } from "../types/sidebar-item";
import { SIDEBAR_LEADING_ICON, sidebar_avatar_slot_class_name, sidebar_leading_class_name } from "../lib/sidebar-row";

/**
 * 渲染行首节点。
 *
 * 形状由调用点声明（`shape`），槽宽由形状推出——两档一一对应：
 *
 * | 形状 | 槽 | 内容 |
 * | --- | --- | --- |
 * | `icon` | 16 | 单个图标 |
 * | `avatar` | 32 | 头像 |
 */
export function SidebarLeading({ children, shape = "avatar", interactive = false, class_name }: SidebarLeadingProps) {
  return <span
    aria-hidden={interactive ? undefined : true}
    className={cn(shape === "avatar" ? sidebar_avatar_slot_class_name : sidebar_leading_class_name(SIDEBAR_LEADING_ICON), class_name)}
  >{children}</span>;
}
