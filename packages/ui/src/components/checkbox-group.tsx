"use client";

/** Multiple selection using the shared option layout and Base UI checkbox state. */
import { CheckboxGroup as Primitive } from "@base-ui/react/checkbox-group";

import { cn } from "../lib/utils";
import type { ChoiceGroupLayout } from "../types/choice-option";
import { checkbox_control as CheckboxControl } from "./checkbox";
import { choice_option as ChoiceOption } from "./choice-option";

/** A group whose selected values can coexist. */
export interface CheckboxGroupProps extends Omit<Primitive.Props, "children" | "render" | "allValues">, ChoiceGroupLayout<string> {
  /** Repeated field name for the selected values in a native form. */
  name?: string;
  /** ID of the form owning the inputs when this group sits outside it. */
  form?: string;
}

function checkbox_group({ options, type = "inline", density, name, form, className, ...props }: CheckboxGroupProps) {
  return (
    <Primitive {...props} data-slot="checkbox-group" data-choice-type={type}
      className={state => cn("dc-choice-group", typeof className === "function" ? className(state) : className)}>
      {options.map(({ value, disabled, ...content }) => (
        <ChoiceOption key={value} type={type} density={density} {...content}
          render_control={association => <CheckboxControl {...association} name={name} form={form} value={value} disabled={disabled} />} />
      ))}
    </Primitive>
  );
}

export { checkbox_group as CheckboxGroup };
