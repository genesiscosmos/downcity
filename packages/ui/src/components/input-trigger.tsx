/** Native field trigger; the SDK skin controls geometry while the host owns its popup. */
import { forwardRef } from "react";
import { cn } from "../lib/utils";
import type { InputTriggerProps } from "../types/field";
import { input_trigger_class_name } from "./input_styles";

const input_trigger = forwardRef<HTMLButtonElement, InputTriggerProps>(
  ({ control_size = "default", className: class_name, type = "button", ...props }, ref) => (
    <button ref={ref} data-slot="input-trigger" {...props} type={type} data-control-size={control_size}
      className={cn(input_trigger_class_name, class_name)} />
  ),
);
input_trigger.displayName = "InputTrigger";

export { input_trigger as InputTrigger };
