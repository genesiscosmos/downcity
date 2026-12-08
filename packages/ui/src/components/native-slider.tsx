/** SDK 原生滑块适配；保留 input 事件与 ref，复用 SDK 条形皮肤和焦点反馈。 */

import type { InputHTMLAttributes } from "react";
import { cn } from "../lib/utils";

/** 数值滑块属性。 */
export interface NativeSliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  /** 当前数值。 */
  value: number;
  /** 最小值。 */
  min: number;
  /** 最大值。 */
  max: number;
  /** 数值步长。 */
  step: number;
  /** 数值变化回调。 */
  on_value_change(value: number): void;
}

/** 与 Duobox 外观设置一致的紧凑滑块。 */
export function NativeSlider({ value, min, max, step, on_value_change, className, ...props }: NativeSliderProps) {
  const progress = max <= min ? 0 : Math.min(100, Math.max(0, (value - min) / (max - min) * 100));
  return <div className={cn("dc-slider-native", className)} aria-invalid={props["aria-invalid"]}>
    <span className="dc-slider-track" aria-hidden="true">
      <span className="dc-slider-fill" style={{ width: `${progress}%` }} />
    </span>
    <span className="dc-slider-native-thumb" aria-hidden="true" style={{ insetInlineStart: `${progress}%` }} />
    <input {...props} type="range" min={min} max={max} step={step} value={value} onChange={(event) => on_value_change(Number(event.target.value))} />
  </div>;
}
