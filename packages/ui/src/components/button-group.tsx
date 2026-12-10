/**
 * Downcity ButtonGroup 按钮组合容器。
 *
 * 关键说明（中文）
 * - Button 自行绘制底色、文字和交互状态，分组不添加背景。
 * - 每个 Button 保留外侧圆角与内边距，内部连接处平直；相邻 outline 按钮共用一道描边。
 * - 支持横向与纵向组合，不管理选中状态；Button 尺寸和组外样式由自身持有。
 */

import { cn } from "../lib/utils";
import type { DowncityButtonGroupProps } from "../types/components";

function button_group({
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

export { button_group as ButtonGroup };
