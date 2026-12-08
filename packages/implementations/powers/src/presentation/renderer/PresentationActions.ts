/** 固定版 OpenUI 动作适配：保留原控件文字和显式动作，隔离上游自动附加的卡片上下文。 */
import { createContext, createElement, useContext, useLayoutEffect, useRef, type SyntheticEvent } from "react";
import { useStateField, type DefinedComponent } from "@openuidev/react-lang";

/** 一次真实控件激活的短暂快照，不持久化整个视图。 */
export interface PresentationActivation {
  /** 点击时读取的可见文字或图标可访问名称。 */
  label: string;
  /** 原始求值动作，避免上游卡片向 context 追加整段 item 文本。 */
  actions: unknown[];
  /** 真实挂载表单字段的值；包括绑定变量和尚未修改的默认值。 */
  form_values?: Record<string, unknown>;
}
/** 仅注册当前命名表单内挂载的字段，卸载即移除；不扫描全局 store。 */
export const PresentationFormContext = createContext<Map<string, () => unknown> | null>(null);
/** 在激活时读取字段，避免表单值和全局本地状态混淆。 */
export function snapshot_presentation_form(fields: Map<string, () => unknown> | null): Record<string, unknown> | undefined {
  return fields ? Object.fromEntries([...fields].map(([name, read]) => [name, read()])) : undefined;
}
const field_names = new Set(["Input", "TextArea", "Select", "Slider", "DatePicker", "CheckBoxGroup", "RadioGroup", "SwitchGroup", "Chips", "OptionCards"]);
/** Renderer 拥有激活快照；各入口只报告正在被用户操作的控件。 */
export const PresentationActivationContext = createContext<(activation: PresentationActivation) => void>(() => {});

/** 从真实交互节点取文字，SVG/纯图标使用其可访问名称。 */
export function presentation_control_label(target: EventTarget | null): string {
  const control = target instanceof Element ? target.closest('button,[role="button"]') : null;
  return (control?.textContent?.trim() || control?.getAttribute("aria-label") || "").trim();
}

/** 包装动作入口而不改变既有控件排版、状态、键盘和表单验证逻辑。 */
export function adapt_presentation_actions(definition: DefinedComponent): DefinedComponent {
  const original = definition.component;
  if (definition.name === "Form") return { ...definition, component: function PresentationFormAdapter(input) {
    const fields = useRef(new Map<string, () => unknown>());
    return createElement(PresentationFormContext.Provider, { value: fields.current }, createElement(original, input));
  } };
  if (field_names.has(definition.name)) return { ...definition, component: function PresentationFieldAdapter(input) {
    const fields = useContext(PresentationFormContext);
    const field_name = String(input.props.name);
    const field = useStateField(field_name, input.props.value);
    const current = useRef(() => field.value);
    current.current = () => {
      if (["CheckBoxGroup", "SwitchGroup"].includes(definition.name)) return Object.fromEntries((Array.isArray(input.props.items) ? input.props.items : []).map((item: { /** 求值后的 checkbox/switch 属性。 */ props: { /** 字段名。 */ name: string; /** 可见默认状态。 */ defaultChecked?: boolean } }) => [item.props.name, field.value?.[item.props.name] ?? item.props.defaultChecked ?? false]));
      return field.value ?? input.props.defaultValue ?? (definition.name === "Slider" ? [input.props.min] : definition.name === "Chips" || definition.name === "OptionCards" ? (input.props.type === "multiple" ? [] : null) : "");
    };
    useLayoutEffect(() => {
      const read = () => current.current();
      fields?.set(field_name, read);
      return () => { if (fields?.get(field_name) === read) fields.delete(field_name); };
    }, [fields, field_name]);
    return createElement(original, input);
  } };
  if (!["Button", "IconButton", "ListBlock", "SnippetCardBlock", "OverviewCardBlock", "ContextCardBlock", "CompositeCardBlock", "VisualCardBlock"].includes(definition.name)) return definition;
  return { ...definition, component: function PresentationActionAdapter(input) {
    const activate = useContext(PresentationActivationContext);
    const fields = useContext(PresentationFormContext);
    const capture = (event: SyntheticEvent) => {
      const props = input.props as Record<string, unknown>;
      const actions = [props.action];
      if (Array.isArray(props.items)) for (const item of props.items) actions.push(item?.props?.action);
      activate({ label: presentation_control_label(event.target), actions, form_values: snapshot_presentation_form(fields) });
    };
    // 空 ActionPlan 禁止上游 Button 在缺少 action 时默认发送 label。
    const props = ["Button", "IconButton"].includes(definition.name) && !input.props.action ? { ...input.props, action: { steps: [] } } : input.props;
    return createElement("span", { style: { display: "contents" }, onClickCapture: capture, onKeyDownCapture: capture }, createElement(original, { ...input, props }));
  } };
}

/** 只选择模型明确声明的 @ToAssistant，拒绝默认文字和旧对象动作。 */
export function explicit_presentation_step(actions: unknown[], intent: string): { /** 显式请求。 */ message: string; /** 原始 context。 */ context?: unknown } | null {
  for (const action of actions) {
    if (!action || typeof action !== "object" || !("steps" in action) || !Array.isArray(action.steps)) continue;
    for (const step of action.steps) if (step.type === "continue_conversation" && step.message === intent) return step;
  }
  return null;
}
