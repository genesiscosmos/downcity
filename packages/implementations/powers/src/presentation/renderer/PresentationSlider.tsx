/**
 * OpenUI SliderBlock 的 SDK 桥接：保留连续/离散、数值/范围编辑、200ms 延迟提交及字段校验。
 * SDK 提供滑轨、输入和浮层原语；此模块只承担原 SliderBlock 的组合行为。
 */
import { Input, Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue, Slider } from "@downcity/ui";
import type { ComponentRenderProps } from "@openuidev/react-lang";
import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { use_presentation_field, type PresentationFieldProps } from "./PresentationField.js";

/** 参数对应固定版上游 SliderSchema，调用顺序和 binding 不变。 */
interface PresentationSliderProps extends PresentationFieldProps {
  /** continuous 显示文本数值；discrete 显示步长选项与刻度。 */
  variant?: "continuous" | "discrete";
  /** 滑轨最小值。 */
  min: number;
  /** 滑轨最大值。 */
  max: number;
  /** 相邻合法步长；连续模式与上游一样至少为一。 */
  step?: number;
  /** 未提供字段值时使用；两个数值表示范围。 */
  defaultValue?: number[];
  /** 可见名称；未设置时使用字段名。 */
  label?: string;
}

/** 数值编辑框保存输入草稿，防止编辑小数或无效文本时被受控值覆盖。 */
interface SliderValueInputProps {
  /** 已解析的滑块数值。 */
  value: number;
  /** 数字格式可解析时通知组合控件。 */
  on_change: (value: number) => void;
  /** 流式期间禁止编辑。 */
  disabled: boolean;
  /** 上下限或范围顺序错误。 */
  error: string;
  /** 单值或范围端点的可访问名称。 */
  label: string;
}

/** 沿用上游 ValueInput 的草稿行为；文本与可解析的数值分开保存。 */
function presentation_slider_value_input({ value, on_change, disabled, error, label }: SliderValueInputProps) {
  const [draft, set_draft] = useState<string | number>(value);
  const [is_focused, set_is_focused] = useState(false);
  useEffect(() => { if (!is_focused) set_draft(value); }, [value, is_focused]);
  return <Input type="text" value={draft} aria-label={label} aria-invalid={!!error} disabled={disabled}
    control_size="compact" onFocus={() => set_is_focused(true)} onBlur={() => set_is_focused(false)}
    onChange={(event) => {
      set_draft(event.target.value);
      if (!Number.isNaN(Number(event.target.value))) on_change(Number(event.target.value));
    }} />;
}

/** 上游滑轨端点使用 compact 数字，精确值仍保留在编辑框。 */
function format_slider_number(value: number): string {
  return value >= 1000 ? new Intl.NumberFormat("en-US", { notation: "compact", compactDisplay: "short" }).format(value).toLowerCase() : String(value);
}

/** 交互中立即更新本地轨道，以原有 200ms debounce 写回 OpenUI binding。 */
export function presentation_slider({ props }: ComponentRenderProps<PresentationSliderProps>) {
  const binding = use_presentation_field(props);
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const source_value = (binding.field.value as number[] | undefined) ?? props.defaultValue;
  const [value, set_value] = useState(source_value ?? [min]);
  const pending_value = useRef<number[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commit_ref = useRef((next_value: number[]) => {});
  commit_ref.current = (next_value) => {
    binding.field.setValue(next_value);
    binding.validate(next_value[0]);
  };
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const pending = pending_value.current;
    pending_value.current = null;
    if (pending) commit_ref.current(pending);
  }, []);
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    // 响应外部 @Set/@Reset；过期的拖拽延迟不能覆盖刚刚收到的绑定值。
    clearTimeout(timer.current);
    pending_value.current = null;
    set_value(source_value ?? [min]);
  }, [source_value, min]);
  const change_value = (next_value: number[]) => {
    set_value(next_value);
    pending_value.current = next_value;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 200);
  };
  const is_discrete = props.variant === "discrete";
  const is_range = value.length > 1;
  const step = is_discrete ? (props.step ?? 1) : Math.max(1, props.step ?? 1);
  const check_value = (next_value: number) => Number.isNaN(next_value) ? "Invalid number" :
    next_value < min || next_value > max ? `Value must be between ${min} and ${max}` : "";
  const min_error = is_range && value[0]! > value[1]! ? "Min must be less than max" : check_value(value[0]!);
  const max_error = is_range ? check_value(value[1]!) : "";
  const error = !binding.is_streaming && !is_discrete ? min_error || max_error : "";
  // 与上游一样在流式结束后才构造步长列表，避免尚未到达的 step 膨胀选项数。
  const options = !binding.is_streaming && is_discrete && step > 0 && Number.isFinite((max - min) / step) ?
    Array.from({ length: Math.max(0, Math.floor((max - min) / step) + 1) }, (_, index) => min + index * step) : [];
  const label = props.label || binding.field.name;
  const label_id = `${binding.field.name}-slider-label`;
  return <div id={binding.field.name} className="downcity-presentation-slider">
    <div className="downcity-presentation-slider-header">
      <span id={label_id} className="downcity-presentation-slider-label">{label}</span>
      {!binding.is_streaming ? <div className="downcity-presentation-slider-values">
        {(is_range ? [0, 1] : [0]).map((index) => {
          const value_label = is_range ? `${label} (${index === 0 ? "min" : "max"})` : label;
          if (!is_discrete) return createElement(presentation_slider_value_input, {
            key: index, value: value[index] ?? min, label: value_label,
            disabled: binding.is_streaming, error: index === 0 ? min_error : max_error,
            on_change: (next_value) => change_value(value.map((current, value_index) => value_index === index ? next_value : current)),
          });
          const available = options.filter((option) => !is_range || (index === 0 ? option < value[1]! : option > value[0]!));
          return <Select key={index} value={String(value[index])} items={available.map((option) => ({ value: String(option), label: String(option) }))}
            disabled={binding.is_streaming} onValueChange={(next_value) => {
              if (next_value !== null) change_value(value.map((current, value_index) => value_index === index ? Number(next_value) : current).sort((left, right) => left - right));
            }}>
            <SelectTrigger size="compact" aria-label={value_label}><SelectValue /></SelectTrigger>
            <SelectContent><SelectGroup>{available.map((option) => <SelectItem key={option} value={String(option)}>{String(option)}</SelectItem>)}</SelectGroup></SelectContent>
          </Select>;
        })}
      </div> : null}
    </div>
    {error ? <span role="status" className="downcity-presentation-slider-error">{error}</span> : null}
    <div className="downcity-presentation-slider-track">
      <Slider name={binding.field.name} value={value} min={min} max={max} step={step} minStepsBetweenValues={1}
        thumbCollisionBehavior="none" disabled={binding.is_streaming} aria-labelledby={label_id}
        onValueChange={(next_value) => change_value((Array.isArray(next_value) ? next_value : [next_value]).sort((left, right) => left - right))} />
      {options.length && max > min ? <div className="downcity-presentation-slider-ticks" aria-hidden="true">{options.map((option) =>
        <span key={option} style={{ left: `${(option - min) / (max - min) * 100}%` }}
          data-active={is_range ? option >= value[0]! && option <= value[1]! : option <= value[0]!} />,
      )}</div> : null}
    </div>
    <div className="downcity-presentation-slider-bounds"><span>{format_slider_number(min)}</span><span>{format_slider_number(max)}</span></div>
  </div>;
}
