"use client";

/** Standalone, grouped, and native checkboxes share the same marker and state colors. */
import type { ComponentPropsWithRef } from "react";
import { Checkbox as Primitive } from "@base-ui/react/checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";

import { cn } from "../lib/utils";
import type { ChoiceContent, ChoiceType } from "../types/choice-option";
import { choice_option as ChoiceOption } from "./choice-option";

/** One boolean field, optionally presented as a titled option. */
export type CheckboxProps = Omit<Primitive.Root.Props, "children"> & (
  | {
    /** Standalone 16px control; use an external label if needed. */
    type?: "inline";
    /** A bare control does not render a title. */
    label?: undefined;
    /** A bare control does not render supporting copy. */
    description?: never;
    /** A bare control does not render a decorative icon. */
    icon?: never;
    /** A bare control does not render a trailing action. */
    action?: never;
  }
  | (ChoiceContent & {
    /** Use an inline labeled control, a compact item or an outlined block. */
    type?: Exclude<ChoiceType, "list">;
  })
);

/** Internal primitive adapter also used by CheckboxGroup; geometry belongs to its row. */
export function checkbox_control({ className, ...props }: Primitive.Root.Props) {
  return (
    <Primitive.Root data-slot="checkbox" data-control-size="compact"
      className={state => cn("peer dc-choice dc-checkbox", typeof className === "function" ? className(state) : className)} {...props}>
      <Primitive.Indicator data-slot="checkbox-indicator" className="dc-choice-indicator">
        <CheckIcon data-slot="checkbox-check" />
        <MinusIcon data-slot="checkbox-mixed" />
      </Primitive.Indicator>
    </Primitive.Root>
  );
}

const CheckboxControl = checkbox_control;

function checkbox({ type = "inline", label, description, icon, action, ...props }: CheckboxProps) {
  if (label === undefined) return <CheckboxControl {...props} />;
  return <ChoiceOption type={type} label={label} description={description} icon={icon} action={action} id={props.id}
    render_control={association => <CheckboxControl {...props} {...association}
      aria-labelledby={props["aria-labelledby"] ?? (props["aria-label"] ? undefined : association["aria-labelledby"])}
      aria-describedby={[props["aria-describedby"], association["aria-describedby"]].filter(Boolean).join(" ") || undefined} />} />;
}

/** Preserve native checkbox events, form ownership and browser reset. */
function native_checkbox({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type">) {
  return <input {...props} type="checkbox" data-control-size="compact" className={cn("dc-choice dc-checkbox", className)} />;
}

/** Preserve native radio grouping by form and name. */
function native_radio({ className, ...props }: Omit<ComponentPropsWithRef<"input">, "type">) {
  return <input {...props} type="radio" data-control-size="compact" className={cn("dc-choice dc-radio", className)} />;
}

export { checkbox as Checkbox, native_checkbox as NativeCheckbox, native_radio as NativeRadio };
