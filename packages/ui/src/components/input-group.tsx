/**
 * A single painted field containing direct native/SDK text members and accessories.
 * Only known direct text members receive sizing, disabled, readonly and invalid props;
 * native form, ref, value and IME events are never replaced or intercepted.
 */
import { Children, cloneElement, isValidElement } from "react";
import { cn } from "../lib/utils";
import type { FieldAddonProps, FieldGroupProps, FieldInputProps, FieldTextareaProps } from "../types/field";
import { Input } from "./input";
import { Textarea } from "./textarea";

function input_group({ className: class_name, control_size = "default", disabled = false, readOnly: read_only = false, children, ...props }: FieldGroupProps) {
  let member_count = 0;
  let disabled_count = 0;
  let readonly_count = 0;
  let multiline = false;
  const content = Children.map(children, (child) => {
    if (!isValidElement<FieldInputProps | FieldTextareaProps>(child) || (child.type !== Input && child.type !== Textarea && child.type !== input_group_input && child.type !== input_group_textarea)) return child;
    multiline ||= child.type === Textarea || child.type === input_group_textarea;
    const member_disabled = disabled || Boolean(child.props.disabled);
    const member_readonly = read_only || Boolean(child.props.readOnly);
    member_count += 1;
    if (member_disabled) disabled_count += 1;
    if (member_readonly || member_disabled) readonly_count += 1;
    return cloneElement(child, {
      control_size,
      disabled: member_disabled,
      readOnly: member_readonly,
      "aria-invalid": props["aria-invalid"] ?? child.props["aria-invalid"],
      className: cn(child.props.className, "dc-field-member"),
    });
  });
  return (
    <div {...props} data-slot="input-group" data-control-size={control_size} data-multiline={multiline || undefined}
      aria-disabled={disabled || (member_count > 0 && disabled_count === member_count) || props["aria-disabled"]}
      aria-readonly={read_only || (member_count > 0 && readonly_count === member_count) || props["aria-readonly"]}
      className={cn("dc-field-group", class_name)}>{content}</div>
  );
}

function input_group_addon({ className: class_name, align = "inline-start", ...props }: FieldAddonProps) {
  return <div {...props} data-slot="input-group-addon" data-align={align} className={cn("dc-field-addon", class_name)} />;
}

function input_group_input({ className: class_name, control_size = "default", ...props }: FieldInputProps) {
  return <input {...props} data-slot="input-group-input" data-control-size={control_size} className={cn("dc-field dc-field-input dc-field-member", class_name)} />;
}

function input_group_textarea({ className: class_name, control_size = "default", ...props }: FieldTextareaProps) {
  return <textarea {...props} data-slot="input-group-textarea" data-control-size={control_size} className={cn("dc-field dc-field-textarea dc-field-member", class_name)} />;
}

export { input_group as InputGroup, input_group_addon as InputGroupAddon, input_group_input as InputGroupInput, input_group_textarea as InputGroupTextarea };
