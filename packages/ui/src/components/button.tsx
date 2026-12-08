/**
 * Downcity Button 基础组件。
 *
 * 关键说明（中文）
 * - Desktop、Power 与生成界面共用同一组件及尺寸：default/compact 24px、action 32px、large 56px。
 * - 默认 ghost；variant 选择颜色职责，size 选择几何，原生状态由 Base UI 提供。
 */

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../lib/utils";

const button_variants = cva(
  "dc-button inline-flex flex-none items-center justify-center whitespace-nowrap rounded-control border-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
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
        default: "h-6 w-auto min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-3.5",
        compact: "h-6 w-auto min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-3.5",
        action: "h-8 w-auto min-w-0 gap-1.5 px-3 text-xs leading-4 [&_svg]:size-4",
        full: "h-6 w-full min-w-0 justify-start gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-3.5",
        sidebar: "h-8 w-full min-w-0 justify-start gap-2 rounded-item px-2 text-xs [&_svg]:size-4",
        large: "h-14 w-full gap-2 px-5 text-base font-medium leading-4 [&_svg]:size-4",
        xs: "h-6 min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-3.5",
        sm: "h-6 min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-3.5",
        lg: "h-14 w-full gap-2 px-5 text-base font-medium leading-4 [&_svg]:size-4",
        icon: "size-6 shrink-0 p-0 [&_svg]:size-3.5",
        "icon-xs": "size-6 shrink-0 p-0 [&_svg]:size-3.5",
        "icon-sm": "size-6 shrink-0 p-0 [&_svg]:size-3.5",
        "icon-lg": "size-10 shrink-0 p-0 [&_svg]:size-4",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "ghost",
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
