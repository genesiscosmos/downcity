/**
 * Downcity Spinner 加载指示器。
 *
 * 关键说明（中文）
 * - 仅表达进行中的异步状态，不维护任务生命周期。
 * - 默认继承当前文本颜色，便于在按钮、菜单和空状态中组合。
 */

import { LoaderCircleIcon } from "lucide-react";

import type { DowncitySpinnerProps, DowncitySpinnerSize } from "../types/components";
import { cn } from "../lib/utils";

const spinner_size_class_names: Record<DowncitySpinnerSize, string> = {
  sm: "size-(--ui-control-icon-size)",
  default: "size-(--ui-icon-size-16)",
  lg: "size-(--ui-icon-size-20)",
};

function spinner({
  className: class_name,
  size = "default",
  ...props
}: DowncitySpinnerProps) {
  return (
    <LoaderCircleIcon
      data-slot="spinner"
      aria-hidden="true"
      className={cn("dc-spinner", spinner_size_class_names[size], class_name)}
      {...props}
    />
  );
}

export { spinner as Spinner };
