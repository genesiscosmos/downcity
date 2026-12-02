"use client";

/**
 * Downcity Tabs 组件组。
 *
 * 关键说明（中文）
 * - 用于同层级内容切换，支持横向与纵向布局。
 * - 默认提供 `default` 与 `line` 两种列表风格，适配控制台配置面板。
 */

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      orientation={orientation}
      data-orientation={orientation}
      className={(control_state) => cn("group/tabs dc-tabs", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list dc-tabs-list",
  {
    variants: {
      variant: {
        default: "dc-tabs-list-default",
        line: "dc-tabs-list-line",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function TabsList({
  className,
  variant = "default",
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={(control_state) => cn(tabsListVariants({ variant }), typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={(control_state) => cn("dc-tabs-trigger", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={(control_state) => cn("dc-tabs-content", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
