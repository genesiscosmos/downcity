/**
 * Downcity Button 基础组件。
 *
 * 关键说明（中文）
 * - 默认采用 Downcity Console 的紧凑交互风格。
 * - variant 只选择共享 CSS 的颜色职责，size 保持既有几何；原生状态由 Base UI 提供。
 */

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../lib/utils";

const button_variants = cva(
  "dc-button inline-flex flex-none items-center justify-center whitespace-nowrap rounded-md border border-transparent transition-colors disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "[&_svg]:text-current",
        default: "",
        outline: "",
        ghost: "",
        destructive: "",
        "destructive-solid": "[&_svg]:text-current",
        link: "",
      },
      size: {
        default: "h-7 min-w-0 gap-1.5 px-2 text-xs leading-4 [&_svg]:size-3.5",
        xs: "h-6 gap-1 px-1.5 text-[11px] leading-4 [&_svg]:size-3",
        sm: "h-7 gap-1.5 px-2 text-xs leading-4 [&_svg]:size-3.5",
        lg: "h-14 w-full gap-2 px-5 text-sm font-medium leading-4 [&_svg]:size-4",
        icon: "size-7 shrink-0 p-0 [&_svg]:size-3.5",
        "icon-xs": "size-6 shrink-0 p-0 [&_svg]:size-3",
        "icon-sm": "size-7 shrink-0 p-0 [&_svg]:size-3.5",
        "icon-lg": "size-6 shrink-0 p-0 [&_svg]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size,
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof button_variants>) {
  const visible_children = React.Children.toArray(children).filter(Boolean);
  // 显式尺寸始终优先；只有未指定尺寸时才根据单个图标推断默认值。
  const icon_only = visible_children.length === 1 && React.isValidElement(visible_children[0]) && typeof visible_children[0].type !== "string";
  const resolved_size = size ?? (icon_only ? "icon" : "default");
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      className={cn(button_variants({ variant, size: resolved_size, className }))}
      {...props}
    >{children}</ButtonPrimitive>
  );
}

export { Button, button_variants };
