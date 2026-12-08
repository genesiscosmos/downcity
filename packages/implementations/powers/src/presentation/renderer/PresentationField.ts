/** OpenUI 字段生命周期桥接：保留原始 binding、表单注册、校验和流式禁用语义。 */
import { parseStructuredRules, useFormValidation, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { useEffect, useMemo } from "react";

/** 适配层只消费已由上游 schema 验证的字段；value 保持原始 ReactiveAssign。 */
export interface PresentationFieldProps {
  /** OpenUI 表单字段名；useStateField 解析表单命名空间。 */
  name: string;
  /** 上游值或响应式绑定，必须原样交给 useStateField。 */
  value?: unknown;
  /** 上游结构化校验规则；解析和错误状态仍由 OpenUI 管理。 */
  rules?: unknown;
}

/** 复用上游注册时机，不把 SDK 原生表单存储引入 OpenUI 状态。 */
export function use_presentation_field({ name, value, rules: raw_rules }: PresentationFieldProps) {
  const field = useStateField(name, value);
  const is_streaming = useIsStreaming();
  const validation = useFormValidation();
  const rules = useMemo(() => parseStructuredRules(raw_rules), [raw_rules]);
  const has_rules = rules.length > 0;
  useEffect(() => {
    if (!is_streaming && has_rules && validation) {
      validation.registerField(field.name, rules, () => field.value);
      return () => validation.unregisterField(field.name);
    }
    return undefined;
  }, [field.name, field.value, validation, has_rules, is_streaming, rules]);
  return {
    field,
    is_streaming,
    error: validation?.errors[field.name],
    clear_error: () => validation?.clearFieldError(field.name),
    validate: (next_value: unknown) => {
      if (has_rules) validation?.validateField(field.name, next_value, rules);
    },
    change_text: (next_value: string) => {
      field.setValue(next_value);
      if (has_rules) validation?.clearFieldError(field.name);
    },
    change_choice: (next_value: unknown) => {
      field.setValue(next_value);
      if (has_rules) validation?.validateField(field.name, next_value, rules);
    },
  };
}
