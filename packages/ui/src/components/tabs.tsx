"use client";

/**
 * Downcity Tabs 组件组。
 *
 * 关键说明（中文）
 * - 用于同层级内容切换，支持横向与纵向布局。
 * - 默认提供 `default` 与 `line` 两种列表风格，适配控制台配置面板。
 */

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { createContext, useContext } from "react";
import { SelectorTrack } from "./selector-track";
import { cva } from "class-variance-authority";
import { SelectorItemView, type SelectorLayoutProps } from "./selector";

import { cn } from "../lib/utils";

const tabs_orientation = createContext<TabsPrimitive.Root.Orientation>("horizontal");

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <tabs_orientation.Provider value={orientation}>
      <TabsPrimitive.Root
        data-slot="tabs"
        orientation={orientation}
        data-orientation={orientation}
        className={(control_state) => cn("group/tabs dc-tabs", typeof className === "function" ? className(control_state) : className)}
        {...props}
      />
    </tabs_orientation.Provider>
  );
}

const tabsListVariants = cva(
  "group/tabs-list dc-tabs-list dc-selector",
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
  size = "default",
  full_width,
  ...props
}: TabsPrimitive.List.Props & SelectorLayoutProps) {
  return (
    <SelectorTrack orientation={useContext(tabs_orientation)} size={size} variant={variant} full_width={full_width}
      class_name={cn(tabsListVariants({ variant }), typeof className === "string" && className)}>
      <TabsPrimitive.List data-slot="tabs-list"
        className={state => cn("dc-selector-options", typeof className === "function" && className(state))}
        {...props} />
    </SelectorTrack>
  );
}

/** 继承 SelectorItem 的呈现和反馈，面板关联与键盘操作仍由 Tabs 管理。 */
function TabsTrigger(props: TabsPrimitive.Tab.Props) {
  return <SelectorItemView tab={props} />;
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
