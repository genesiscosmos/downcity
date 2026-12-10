/**
 * SDK single-line field. Base UI retains native form/ref/composition behavior;
 * the shared dc-field skin owns geometry, themes and every interaction state.
 */

import { Input as InputPrimitive } from "@base-ui/react/input";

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

export { input_control as Input };
