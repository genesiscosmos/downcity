/** Lay out one form control with its label and feedback; the caller owns value and validation. */
import { cloneElement, useId } from "react";
import { cn } from "../lib/utils";
import type { DowncityFormFieldProps } from "../types/components";

function form_field({ label, description, error, required = false, children, horizontal = false, className }: DowncityFormFieldProps) {
  const field_id = useId();
  const control_id = children.props.id ?? field_id;
  const show_description = Boolean(description) && (horizontal || !error);
  const description_id = show_description ? `${field_id}-hint` : undefined;
  const error_id = error ? `${field_id}-error` : undefined;
  const described_by = [children.props["aria-describedby"], description_id, error_id].filter(Boolean).join(" ") || undefined;
  const hint = description_id ? <p id={description_id} className="dc-form-description">{description}</p> : null;

  return (
    <div data-slot="form-field" data-layout={horizontal ? "horizontal" : "vertical"} className={cn("dc-form-field", className)}>
      <div className="dc-form-field-heading">
        <label className="dc-form-label" htmlFor={control_id}>
          {label}{required ? <span className="dc-form-required" aria-hidden="true">*</span> : null}
        </label>
        {horizontal ? hint : null}
      </div>
      <div className="dc-form-field-content">
        {cloneElement(children, {
          id: control_id,
          "aria-describedby": described_by,
          "aria-invalid": error_id ? true : children.props["aria-invalid"],
          "aria-required": required || children.props["aria-required"],
        })}
        {error_id ? <p id={error_id} className="dc-form-error">{error}</p> : null}
        {!horizontal ? hint : null}
      </div>
    </div>
  );
}

export { form_field as FormField };
