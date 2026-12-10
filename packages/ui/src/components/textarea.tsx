/**
 * SDK native multiline field. The shared skin supplies state and geometry;
 * rows, refs, controlled values and IME/composition events pass through unchanged.
 */

import * as React from "react";

import { cn } from "../lib/utils";
import type { FieldTextareaProps } from "../types/field";

const textarea_control = React.forwardRef<HTMLTextAreaElement, FieldTextareaProps>(
  ({ className: class_name, control_size = "default", appearance = "field", ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        {...props}
        data-control-size={control_size}
        className={cn(appearance === "plain" ? "dc-textarea-plain" : "dc-field dc-field-textarea", class_name)}
      />
    );
  },
);

textarea_control.displayName = "Textarea";

export { textarea_control as Textarea };
