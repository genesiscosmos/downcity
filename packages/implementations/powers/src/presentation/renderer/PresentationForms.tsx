/**
 * 固定版 OpenUI 基础表单控件的 SDK 适配。
 * schema 与参数顺序沿用目录原定义；OpenUI 管理字段与动作，@downcity/ui 管理原语、键盘和皮肤。
 * Form/FormControl 继续使用上游上下文；外层 PresentationActions 保留激活快照和显式提交语义。
 */
import {
  Button, Checkbox, Input, RadioGroup, RadioGroupItem, Select, SelectContent,
  SelectGroup, SelectItem, SelectTrigger, SelectValue, Switch, Textarea,
} from "@downcity/ui";
import {
  ACTION_STEPS, useFormName, useFormValidation, useIsStreaming, useTriggerAction,
  type ActionPlan, type ComponentRenderProps, type DefinedComponent,
} from "@openuidev/react-lang";
import { createElement, useId, type ComponentProps } from "react";
import { use_presentation_field, type PresentationFieldProps } from "./PresentationField.js";
import { presentation_slider } from "./PresentationSlider.js";

/** 文本控件参数直接对应上游 Input/TextArea schema。 */
interface PresentationTextProps extends PresentationFieldProps {
  /** 空值时显示的提示。 */
  placeholder?: string;
  /** 单行输入原生类型；默认 text。 */
  type?: string;
  /** 多行输入的可见行数；默认三行。 */
  rows?: number;
}

/** 上游 SelectItem/RadioItem/CheckBoxItem/SwitchItem 的字段并集。 */
interface PresentationChoiceItem {
  /** 子项字段名，作为 checkbox/switch 聚合值的键。 */
  name?: string;
  /** 选择值，用于 select/radio。 */
  value?: string;
  /** 可见选项名称。 */
  label?: string;
  /** 可选补充说明，继续显示在名称下方。 */
  description?: string;
  /** checkbox/switch 尚无存储值时使用的初值。 */
  defaultChecked?: boolean;
}

/** 选择组沿用 OpenUI 子组件节点和存储值。 */
interface PresentationChoiceProps extends PresentationFieldProps {
  /** 求值后的 Item 节点；组组件只消费节点的 props。 */
  items?: Array<{ /** 已通过对应上游 Item schema 的参数。 */ props: PresentationChoiceItem }>;
  /** select 未选中时的提示。 */
  placeholder?: string;
  /** select 尺寸，按共享 SDK 几何映射。 */
  size?: "small" | "medium" | "large";
  /** radio 没有存储值时的初值。 */
  defaultValue?: string;
  /** switch 容器外观；其余组不使用。 */
  variant?: "clear" | "card" | "sunk";
}

/** 按钮参数保持 OpenUI 的动作、表单、尺寸与外观职责。 */
interface PresentationButtonProps {
  /** 文本按钮可见文字，同时传给 OpenUI 动作入口。 */
  label?: string;
  /** 图标按钮的可访问名称和动作文字。 */
  name?: string;
  /** 求值后的 Icon 节点，由原目录渲染以保留图标 fallback。 */
  icon?: unknown;
  /** 原始 ActionPlan；不能提早转换为自定义 onClick 业务。 */
  action?: ActionPlan;
  /** OpenUI 外观名，映射到共享 SDK variant。 */
  variant?: "primary" | "secondary" | "tertiary" | "ghost";
  /** 危险操作保留对应 variant 强度。 */
  type?: "normal" | "destructive";
  /** 上游公开尺寸名，映射到 compact/default/large。 */
  size?: "extra-small" | "small" | "medium" | "large";
  /** 图标按钮的外轮廓。 */
  shape?: "square" | "circle";
}

/** 文本输入保持上游 change 清错、blur 校验、流式禁用及 binding 更新时机。 */
function presentation_input({ props }: ComponentRenderProps<PresentationTextProps>) {
  const binding = use_presentation_field(props);
  return <Input id={binding.field.name} name={binding.field.name} placeholder={props.placeholder || ""}
    type={props.type || "text"} value={(binding.field.value as string | undefined) ?? ""} aria-invalid={!!binding.error}
    disabled={binding.is_streaming} onFocus={binding.clear_error}
    onChange={(event) => binding.change_text(event.target.value)}
    onBlur={(event) => binding.validate(event.target.value)} />;
}

/** 多行文本只替换原语，不改变 rows 和表单生命周期。 */
function presentation_textarea({ props }: ComponentRenderProps<PresentationTextProps>) {
  const binding = use_presentation_field(props);
  return <Textarea id={binding.field.name} name={binding.field.name} placeholder={props.placeholder || ""}
    rows={props.rows || 3} value={(binding.field.value as string | undefined) ?? ""} aria-invalid={!!binding.error}
    disabled={binding.is_streaming} onFocus={binding.clear_error}
    onChange={(event) => binding.change_text(event.target.value)}
    onBlur={(event) => binding.validate(event.target.value)} />;
}

/** Select 根提供标签映射，浮层放入 SDK SelectGroup，空值使用 Base UI 的 null。 */
function presentation_select({ props }: ComponentRenderProps<PresentationChoiceProps>) {
  const binding = use_presentation_field(props);
  const items = (props.items ?? []).filter((item) => item?.props?.value);
  return <Select name={binding.field.name} value={(binding.field.value as string | undefined) || null}
    items={items.map(({ props: item }) => ({ value: item.value!, label: item.label || item.value! }))}
    disabled={binding.is_streaming} onValueChange={(value) => { if (value !== null) binding.change_choice(value); }}>
    <SelectTrigger id={binding.field.name} aria-invalid={!!binding.error} className="downcity-presentation-select-trigger"
      size={props.size === "small" ? "compact" : props.size === "large" ? "large" : "default"}>
      <SelectValue placeholder={props.placeholder || "Select..."} />
    </SelectTrigger>
    <SelectContent><SelectGroup>{items.map(({ props: item }, index) =>
      <SelectItem key={index} value={item.value!}>{item.label || item.value}</SelectItem>,
    )}</SelectGroup></SelectContent>
  </Select>;
}

/** SDK variant 只负责皮肤；OpenUI primary 的校验条件另行保持。 */
function presentation_button_variant(props: PresentationButtonProps): ComponentProps<typeof Button>["variant"] {
  if (props.type === "destructive") return (props.variant ?? "primary") === "primary" ? "destructive-solid" : "destructive";
  return ({ primary: "primary", secondary: "default", tertiary: "ghost", ghost: "ghost" } as const)[props.variant ?? "primary"];
}

/** 保留上游验证规则：primary 按钮只有面向 assistant/custom/mutation 的步骤需要验证。 */
function presentation_button({ props }: ComponentRenderProps<PresentationButtonProps>) {
  const trigger_action = useTriggerAction();
  const form_name = useFormName();
  const validation = useFormValidation();
  const is_streaming = useIsStreaming();
  const size = props.size === "large" ? "large" : ["extra-small", "small"].includes(props.size ?? "") ? "compact" : "action";
  return <Button type="button" variant={presentation_button_variant(props)} size={size} disabled={is_streaming}
    onClick={() => {
      const action = props.action;
      if (validation && (props.variant ?? "primary") === "primary") {
        const needs_validation = action?.steps ? action.steps.some((step) => step.type === ACTION_STEPS.ToAssistant ||
          step.type === "custom_action" || (step.type === ACTION_STEPS.Run && step.refType === "mutation")) : true;
        if (needs_validation && !validation.validateForm()) return;
      }
      trigger_action(props.label ?? "", form_name, action);
    }}>{props.label}</Button>;
}

/** 图标仍由 OpenUI Icon 渲染；SDK Button 承担键盘、禁用和视觉。 */
function presentation_icon_button({ props, renderNode: render_node }: ComponentRenderProps<PresentationButtonProps>) {
  const trigger_action = useTriggerAction();
  const form_name = useFormName();
  const is_streaming = useIsStreaming();
  const size = props.size === "large" ? "icon-lg" : ["extra-small", "small"].includes(props.size ?? "") ? "icon-xs" : "icon";
  return <Button type="button" variant={presentation_button_variant({ ...props, variant: props.variant ?? "secondary" })}
    size={size} aria-label={props.name} disabled={is_streaming} className="downcity-presentation-icon-button"
    data-shape={props.shape ?? "square"}
    onClick={() => trigger_action(props.name ?? "", form_name, props.action)}>{render_node(props.icon)}</Button>;
}

/** Checkbox/Switch 的值保持 item name → boolean 聚合，默认值与存储值合并。 */
function presentation_boolean_group({ props, switch_mode }: ComponentRenderProps<PresentationChoiceProps> & {
  /** 选择 SDK Switch；false 时使用 Checkbox 并保持规则校验。 */
  switch_mode: boolean;
}) {
  const binding = use_presentation_field(props);
  const items = props.items ?? [];
  const group_id = useId();
  if (!items.length) return null;
  const stored = binding.field.value as Record<string, boolean> | undefined;
  const aggregate = Object.fromEntries(items.map(({ props: item }) => [item.name!, stored?.[item.name!] ?? item.defaultChecked ?? false]));
  return <div role="group" id={binding.field.name} className="downcity-presentation-choice-group"
    data-variant={switch_mode ? props.variant ?? "clear" : "clear"}>
    {items.map(({ props: item }, index) => {
      const item_id = `${group_id}-${index}`;
      const description_id = item.description ? `${item_id}-description` : undefined;
      const change = (checked: boolean) => {
        const next_value = { ...aggregate, [item.name!]: checked };
        if (switch_mode) binding.field.setValue(next_value);
        else binding.change_choice(next_value);
      };
      return <label key={index} htmlFor={item_id} className="downcity-presentation-choice-row">
        {switch_mode ? <Switch id={item_id} name={item.name} checked={aggregate[item.name!]} disabled={binding.is_streaming}
          aria-describedby={description_id} onCheckedChange={change} /> :
          <Checkbox id={item_id} name={item.name} checked={aggregate[item.name!]} disabled={binding.is_streaming}
            aria-describedby={description_id} onCheckedChange={change} />}
        <span className="downcity-presentation-choice-copy">{item.label ? <span>{item.label}</span> : null}
          {item.description ? <span id={description_id} className="downcity-presentation-choice-description">{item.description}</span> : null}
        </span>
      </label>;
    })}
  </div>;
}

/** 单选组继续保留原始默认值、组选中事件和即时校验。 */
function presentation_radio_group({ props }: ComponentRenderProps<PresentationChoiceProps>) {
  const binding = use_presentation_field(props);
  const group_id = useId();
  if (!props.items?.length) return null;
  return <RadioGroup id={binding.field.name} name={binding.field.name}
    value={(binding.field.value as string | undefined) ?? props.defaultValue ?? ""}
    disabled={binding.is_streaming} onValueChange={binding.change_choice} className="downcity-presentation-choice-group">
    {props.items.map(({ props: item }, index) => {
      const item_id = `${group_id}-${index}`;
      return <label key={index} htmlFor={item_id} className="downcity-presentation-choice-row">
        <RadioGroupItem id={item_id} value={item.value!} aria-describedby={item.description ? `${item_id}-description` : undefined} />
        <span className="downcity-presentation-choice-copy">{item.label ? <span>{item.label}</span> : null}
          {item.description ? <span id={`${item_id}-description`} className="downcity-presentation-choice-description">{item.description}</span> : null}
        </span>
      </label>;
    })}
  </RadioGroup>;
}

/** 只替换已逐项核对的原语，复杂日期/卡片/Chips 继续由上游管理。 */
export function adapt_presentation_forms(definition: DefinedComponent): DefinedComponent {
  const components = {
    Input: presentation_input,
    TextArea: presentation_textarea,
    Select: presentation_select,
    Button: presentation_button,
    IconButton: presentation_icon_button,
    CheckBoxGroup: (input: ComponentRenderProps<PresentationChoiceProps>) => createElement(presentation_boolean_group, { ...input, switch_mode: false }),
    SwitchGroup: (input: ComponentRenderProps<PresentationChoiceProps>) => createElement(presentation_boolean_group, { ...input, switch_mode: true }),
    RadioGroup: presentation_radio_group,
    Slider: presentation_slider,
  };
  const component = components[definition.name as keyof typeof components];
  return component ? { ...definition, component: component as DefinedComponent["component"] } : definition;
}
