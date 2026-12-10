"use client";
/**
 * 宿主胶囊分段选择控件，支持方向键导航、焦点管理和即时选中态。
 * 共享样式将 hover、选中胶囊与标签分层绘制，选中背景直接切换。
 */

import type { KeyboardEvent } from "react";
import { use_selection_indicator } from "../lib/use-selection-indicator";
import { cn } from "../lib/utils";

/** 按内容收缩的紧凑分段控件；选中切换与布局变化均直接定位。 */
export function PillSwitcher<const Value extends string>(props: PillSwitcherProps<Value>) {
  const { group_ref, indicator_ref } = use_selection_indicator<HTMLDivElement>(
    props.value,
    props.options,
    "[data-pill-option]",
    '[data-pill-option][aria-checked="true"]',
  );

  const handle_key_down = (event: KeyboardEvent<HTMLButtonElement>, current_value: Value) => {
    const enabled_options = props.options.filter((option) => !option.disabled);
    const current_index = enabled_options.findIndex((option) => option.value === current_value);
    if (current_index === -1) return;
    let next_index: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") next_index = (current_index - 1 + enabled_options.length) % enabled_options.length;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next_index = (current_index + 1) % enabled_options.length;
    if (event.key === "Home") next_index = 0;
    if (event.key === "End") next_index = enabled_options.length - 1;
    if (next_index === null) return;
    event.preventDefault();
    const option = enabled_options[next_index];
    if (option.value !== props.value) props.on_value_change(option.value);
    group_ref.current?.querySelector<HTMLButtonElement>(`[data-pill-option="${CSS.escape(option.value)}"]`)?.focus();
  };
  const focus_value = props.options.find((option) => option.value === props.value && !option.disabled)?.value
    ?? props.options.find((option) => !option.disabled)?.value;
  const vertical = props.orientation === "vertical";
  return <div ref={group_ref} role="radiogroup" aria-orientation={vertical ? "vertical" : "horizontal"} aria-label={props.aria_label} className={cn("relative isolate inline-flex max-w-full flex-none items-center pill-switcher rounded-full p-1", vertical ? "w-full flex-col gap-1" : "min-h-(--ui-control-height-32) w-fit", props.class_name)}>
    <span ref={indicator_ref} data-pill-indicator aria-hidden="true" />
    {props.options.map((option) => <button
      key={option.value}
      type="button"
      role="radio"
      aria-checked={props.value === option.value}
      aria-label={option.aria_label}
      title={option.title}
      disabled={option.disabled}
      tabIndex={focus_value === option.value ? 0 : -1}
      aria-controls={props.controlled_panel_id}
      aria-expanded={props.controlled_panel_id ? props.value === option.value : undefined}
      data-pill-option={option.value}
      className={cn("relative inline-flex min-w-0 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-full text-2xs leading-none outline-none disabled:pointer-events-none", vertical ? "h-(--ui-control-height-32) w-full px-1" : "h-(--ui-control-height-24) px-2.5")}
      onClick={() => props.on_value_change(option.value)}
      onKeyDown={(event) => handle_key_down(event, option.value)}
    ><span data-pill-label>{option.label}</span></button>)}
  </div>;
}

import type { PillSwitcherProps } from "../types/pill-switcher";
