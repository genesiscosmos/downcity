"use client";

/**
 * Downcity Toggle 基础组件。
 *
 * 关键说明（中文）
 * - 用于单个开关按钮或富交互工具栏按钮。
 * - 支持 `default` 与 `outline` 两种视觉风格，以及多尺寸。
 */

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../lib/utils";

const toggleVariants = cva(
  "group/toggle dc-toggle",
  {
    variants: {
      variant: {
        default: "dc-toggle-default",
        outline: "dc-toggle-outline",
      },
      size: {
        default: "dc-toggle-size-default",
        sm: "dc-toggle-size-sm",
        lg: "dc-toggle-size-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Toggle({
  className,
  variant = "default",
  size = "default",
  children,
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  const visible_children = React.Children.toArray(children).filter(Boolean);
  const is_icon_only = visible_children.length === 1 && React.isValidElement(visible_children[0]) && typeof visible_children[0].type !== "string";

  return (
    <TogglePrimitive
      data-slot="toggle"
      data-icon-only={is_icon_only ? "true" : undefined}
      data-variant={variant}
      data-size={size}
      className={(control_state) => cn(toggleVariants({ variant, size }), typeof className === "function" ? className(control_state) : className)}
      {...props}
    >
      <span
        data-slot="toggle-active-layer"
        className="dc-toggle-active-layer"
      >
        {children}
      </span>
    </TogglePrimitive>
  );
}

export { Toggle, toggleVariants };
