"use client";

/**
 * Downcity Select 选择器组件组。
 *
 * 关键说明（中文）
 * - 基于 Base UI 提供受控、非受控、键盘导航与表单能力。
 * - 选项必须放在 SelectGroup 中，保持分组语义和组合结构稳定。
 * - 触发器采用无边框胶囊按钮；选项以柔和底色和右侧勾选表示当前值。
 * - 浮层在当前主题容器中裁剪独立滚动的列表，沿用主题颜色与常规投影。
 */

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { cn } from "../lib/utils";
import type {
  DowncitySelectContentProps,
  DowncitySelectItemProps,
  DowncitySelectTriggerProps,
} from "../types/components";
import { use_theme_portal_container } from "./theme-container";

const Select = SelectPrimitive.Root;

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return <SelectPrimitive.Value data-slot="select-value" className={(control_state) => cn("dc-select-value", typeof className === "function" ? className(control_state) : className)} {...props} />;
}

function SelectTrigger({
  className,
  children,
  size = "default",
  ...props
}: DowncitySelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-control-size={size === "sm" ? "compact" : size}
      className={(control_state) => cn("dc-field dc-field-trigger dc-select-trigger", typeof className === "function" ? className(control_state) : className)}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon className="dc-select-icon">
        <ChevronDownIcon />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 6,
  positioner_class_name,
  ...props
}: DowncitySelectContentProps) {
  const theme_container = use_theme_portal_container();
  return (
    <SelectPrimitive.Portal container={theme_container}>
      <SelectPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        alignItemWithTrigger={false}
        className={cn("dc-select-positioner", positioner_class_name)}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-surface="floating"
          className={(control_state) => cn(
            "dc-select-popup dc-floating-instant",
            typeof className === "function" ? className(control_state) : className,
          )}
          {...props}
        >
          <SelectPrimitive.List className="dc-select-list">
            {children}
          </SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={(control_state) => cn("dc-select-group", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={(control_state) => cn("dc-select-label", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  description,
  ...props
}: DowncitySelectItemProps) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      data-description={description ? "" : undefined}
      className={(control_state) => cn("dc-select-item", typeof className === "function" ? className(control_state) : className)}
      {...props}
    >
      <div className="dc-select-item-body">
        <SelectPrimitive.ItemText className="dc-select-item-text">
          {children}
        </SelectPrimitive.ItemText>
        {description ? (
          <span className="dc-select-description">
            {description}
          </span>
        ) : null}
      </div>
      <SelectPrimitive.ItemIndicator className="dc-select-item-indicator">
        <CheckIcon />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={(control_state) => cn("dc-select-separator", typeof className === "function" ? className(control_state) : className)}
      {...props}
    />
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
