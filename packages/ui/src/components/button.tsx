/**
 * Downcity Button 基础组件。
 *
 * 关键说明（中文）
 * - Desktop、Power 与生成界面共用同一组件及尺寸：default 28px、compact 24px、action 34px、plus 36px、big 48px、large 56px。
 * - 默认 ghost；variant 选择颜色职责，size 选择尺寸，shape 选择轮廓，原生状态由 Base UI 提供。
 */

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../lib/utils";
import type { DowncityButtonVariant } from "../types/components";

const button_variants = cva(
  "dc-button inline-flex flex-none items-center justify-center whitespace-nowrap border-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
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
      } satisfies Record<DowncityButtonVariant, string>,
      // Shape only changes corners; it does not affect the size or variant.
      shape: {
        rounded: "",
        pill: "dc-button-shape-pill",
      },
      size: {
        default: "dc-button-size-default h-(--ui-control-height-28) w-auto min-w-0 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
        compact: "h-(--ui-control-height-24) w-auto min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
        action: "dc-button-size-action w-auto whitespace-normal wrap-anywhere gap-1.5 text-sm font-medium leading-5 [&_svg]:size-(--ui-control-icon-size)",
        plus: "h-(--ui-control-height-36) w-auto min-w-0 gap-1.5 px-3 text-xs leading-4 [&_svg]:size-(--ui-icon-size-16)",
        big: "h-(--ui-control-height-48) w-auto min-w-0 gap-2 px-4 text-sm font-medium leading-4 [&_svg]:size-(--ui-icon-size-16)",
        full: "h-(--ui-control-height-24) w-full min-w-0 justify-start gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
        sidebar: "h-(--ui-control-height-32) w-full min-w-0 justify-start gap-2 dc-button-size-sidebar px-2 text-xs [&_svg]:size-(--ui-icon-size-16)",
        large: "h-(--ui-control-height-56) w-full gap-2 px-5 text-base font-medium leading-4 [&_svg]:size-(--ui-icon-size-16)",
        xs: "h-(--ui-control-height-24) min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
        sm: "h-(--ui-control-height-24) min-w-0 gap-1 px-1.5 text-2xs leading-4 [&_svg]:size-(--ui-control-icon-size)",
        lg: "h-(--ui-control-height-56) w-full gap-2 px-5 text-base font-medium leading-4 [&_svg]:size-(--ui-icon-size-16)",
        icon: "size-(--ui-control-height-24) shrink-0 p-0 [&_svg]:size-(--ui-control-icon-size)",
        "icon-xs": "size-(--ui-control-height-24) shrink-0 p-0 [&_svg]:size-(--ui-control-icon-size)",
        "icon-sm": "size-(--ui-control-height-24) shrink-0 p-0 [&_svg]:size-(--ui-control-icon-size)",
        "icon-lg": "size-(--ui-control-height-36) shrink-0 p-0 [&_svg]:size-(--ui-icon-size-16)",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "default",
    },
  },
);

/** 将触发器的 ref 传到实际按钮，供浮层测量位置和恢复焦点。 */
const Button = React.forwardRef<HTMLButtonElement, ButtonPrimitive.Props & VariantProps<typeof button_variants>>(function Button({
  className,
  variant = "ghost",
  size,
  shape,
  children,
  ...props
}, ref) {
  const visible_children = React.Children.toArray(children).filter(Boolean);
  // 显式尺寸始终优先；只有未指定尺寸时才根据单个图标推断默认值。
  const icon_only = visible_children.length === 1 && React.isValidElement(visible_children[0]) && typeof visible_children[0].type !== "string";
  const resolved_size = size ?? (icon_only ? "icon" : "default");
  return (
    <ButtonPrimitive
      ref={ref}
      data-slot="button"
      data-variant={variant}
      className={cn(button_variants({ variant, size: resolved_size, shape, className }))}
      {...props}
    >{children}</ButtonPrimitive>
  );
});

export { Button, button_variants };
