/**
 * SDK single-line field. Base UI retains native form/ref/composition behavior;
 * the shared dc-field skin owns geometry, themes and every interaction state.
 */

import { Input as InputPrimitive } from "@base-ui/react/input";
import { forwardRef } from "react";

import { cn } from "../lib/utils";
import type { FieldInputProps } from "../types/field";
import { input_control_class_name } from "./input_styles";

function input_control({ className: class_name, control_size = "default", type, ...props }: FieldInputProps) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      {...props}
      data-control-size={control_size}
      className={cn(input_control_class_name, "dc-field-input", class_name)}
    />
  );
}

/** Native DOM entry point: onChange, composition, selection and ref pass through untouched. */
const native_input = forwardRef<HTMLInputElement, FieldInputProps>(
  ({ className: class_name, control_size = "default", ...props }, ref) => (
    <input
      ref={ref}
      data-slot="input"
      {...props}
      data-control-size={control_size}
      className={cn(input_control_class_name, "dc-field-input", class_name)}
    />
  ),
);
native_input.displayName = "NativeInput";

export { input_control as Input, native_input as NativeInput };
