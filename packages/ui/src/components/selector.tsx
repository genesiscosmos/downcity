"use client";

/** Selector 负责平铺单选；标签页与单选项共用外观，键盘和关联关系由各自的 Base UI 原语管理。 */
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "../lib/utils";
import { SelectorLabel, SelectorTrack } from "./selector-track";

/** Selector 与 TabsList 共用的布局参数。 */
export interface SelectorLayoutProps {
  /** 默认胶囊；line 在选项边缘显示指示线。 */
  variant?: "default" | "line";
  /** 水平胶囊总高度分别为 28、32、40px，默认沿用 Desktop 的 32px。 */
  size?: "sm" | "default" | "lg";
  /** 水平时优先等宽填满空间，放不下的选项折叠到右侧菜单；纵向时填满容器宽度。 */
  full_width?: boolean;
}

/** 页面持有当前选项；内容区和业务状态由页面自行组合。 */
export interface SelectorProps<Value extends string = string> extends SelectorLayoutProps {
  /** 当前选项的稳定值。 */
  value: Value;
  /** 用户选择其他可用选项时提交新值。 */
  on_value_change: (value: Value) => void;
  /** 为单选组提供可访问名称。 */
  aria_label: string;
  /** 受此选择器控制的外部内容区 ID。 */
  controlled_panel_id?: string;
  /** 排列方向，默认水平。 */
  orientation?: "horizontal" | "vertical";
  /** 同时禁用所有选项。 */
  disabled?: boolean;
  /** SelectorItem 或动态生成的选项列表。 */
  children: ReactNode;
  /** 根元素的补充布局。 */
  class_name?: string;
}

/** 单选项的内容可以组合图标、文字和计数。 */
export interface SelectorItemProps {
  /** 同组唯一的值，不依赖显示文案。 */
  value: string;
  /** 选项可见内容，不包含额外的交互控件。 */
  children: ReactNode;
  /** 禁用此项并在方向键导航时跳过。 */
  disabled?: boolean;
  /** 图标选项的可访问名称。 */
  aria_label?: string;
  /** 原生悬停提示。 */
  title?: string;
}

/** Base UI RadioGroup 处理方向键；补齐首尾跳转，按 DOM 顺序跳过禁用项。 */
function move_to_edge(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Home" && event.key !== "End") return;
  const items = event.currentTarget.querySelectorAll<HTMLElement>(
    ':scope > [role="radio"]:not([data-folded], [data-disabled], [aria-disabled="true"], :disabled)',
  );
  const item = items[event.key === "Home" ? 0 : items.length - 1];
  if (!item) return;
  event.preventDefault();
  item.focus();
  item.click();
}

export function Selector<Value extends string>({
  value, on_value_change, aria_label, controlled_panel_id, children, disabled, class_name,
  orientation = "horizontal", variant = "default", size = "default", full_width,
}: SelectorProps<Value>) {
  return (
    <SelectorTrack orientation={orientation} variant={variant} size={size} full_width={full_width}
      class_name={cn("dc-selector", class_name)}>
      <RadioGroup<Value> value={value} onValueChange={on_value_change} disabled={disabled}
        aria-label={aria_label} aria-controls={controlled_panel_id} aria-orientation={orientation}
        data-slot="selector" className="dc-selector-options" onKeyDown={move_to_edge}>
        {children}
      </RadioGroup>
    </SelectorTrack>
  );
}

/** 共用选项渲染入口。TabsTrigger 注入标签页属性，避免在 tab 内嵌套 radio 或按钮。 */
export function SelectorItemView(props: SelectorItemProps | { /** 仅由 SDK 的 TabsTrigger 提供。 */ tab: TabsPrimitive.Tab.Props }) {
  const children = "tab" in props ? props.tab.children : props.children;
  const label = <SelectorLabel>{children}</SelectorLabel>;
  if ("tab" in props) {
    const { className, ...tab } = props.tab;
    return (
      <TabsPrimitive.Tab data-slot="tabs-trigger" {...tab}
        className={(state) => cn("dc-selector-item dc-tabs-trigger", typeof className === "function" ? className(state) : className)}>
        {label}
      </TabsPrimitive.Tab>
    );
  }
  return (
    <Radio.Root data-slot="selector-item" className="dc-selector-item" value={props.value}
      disabled={props.disabled} aria-label={props.aria_label} title={props.title}>
      {label}
    </Radio.Root>
  );
}

/** 对外仅提供单选项契约。 */
export const SelectorItem: (props: SelectorItemProps) => React.JSX.Element = SelectorItemView;
