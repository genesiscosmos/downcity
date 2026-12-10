"use client";

/**
 * Downcity Slider 滑块组件。
 *
 * 关键说明（中文）
 * - 支持单值与范围值，并由 Base UI 负责拖拽、键盘和表单语义。
 * - 宿主拥有实际数值状态，组件只负责交互和展示。
 */

import { Slider as SliderPrimitive } from "@base-ui/react/slider";

import { cn } from "../lib/utils";
import type { DowncitySliderProps } from "../types/components";

function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  "aria-label": aria_label,
  ...props
}: DowncitySliderProps) {
  const resolved_value = value ?? defaultValue ?? min;
  const values = Array.isArray(resolved_value) ? resolved_value : [resolved_value];

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={(control_state) => cn("dc-slider", typeof className === "function" ? className(control_state) : className)}
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      {...props}
    >
      <SliderPrimitive.Control className="dc-slider-control">
        <SliderPrimitive.Track className="dc-slider-track">
          <SliderPrimitive.Indicator className="dc-slider-fill" />
        </SliderPrimitive.Track>
        {values.map((_, index) => (
          <SliderPrimitive.Thumb
            key={index}
            index={index}
            aria-label={aria_label}
            className={(slider_state) => cn(
              "dc-slider-thumb",
              slider_state.dragging && slider_state.activeThumbIndex === index && "dc-slider-thumb-active",
            )}
          />
        ))}
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
