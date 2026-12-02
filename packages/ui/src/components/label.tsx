/**
 * Downcity Label 基础组件。
 *
 * 关键说明（中文）
 * - 用于表单字段标题、辅助说明入口和分组命名。
 * - 默认兼容 `peer-disabled` 与 `group-data-[disabled=true]` 状态透传。
 */

import type * as React from "react";

import { cn } from "../lib/utils";

function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn("dc-label", className)}
      {...props}
    />
  );
}

export { Label };
