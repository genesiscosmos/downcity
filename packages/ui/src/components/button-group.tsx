/**
 * Downcity ButtonGroup 按钮组合容器。
 *
 * 关键说明（中文）
 * - 只负责相邻按钮的布局、边界合并与首尾圆角，不改变 Button 的视觉语义。
 * - 支持横向与纵向组合，Button 在组合外仍保持完全独立。
 */

import { cn } from "../lib/utils";
import type { DowncityButtonGroupProps } from "../types/components";

function ButtonGroup({
  className,
  orientation = "horizontal",
  ...props
}: DowncityButtonGroupProps) {
  return (
    <div
      role="group"
      data-slot="button-group"
      data-orientation={orientation}
      className={cn("group/button-group dc-button-group", className)}
      {...props}
    />
  );
}

export { ButtonGroup };
