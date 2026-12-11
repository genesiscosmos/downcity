"use client";

/** Single selection using the shared option layout and Base UI radio semantics. */
import { Radio } from "@base-ui/react/radio";
import { RadioGroup as Primitive } from "@base-ui/react/radio-group";

import { cn } from "../lib/utils";
import type { ChoiceGroupLayout } from "../types/choice-option";
import { choice_option as ChoiceOption } from "./choice-option";

/** A named choice of one string value, with null available as an explicit option. */
export interface RadioGroupProps<Value extends string | null = string> extends Omit<Primitive.Props<Value>, "children" | "render">, ChoiceGroupLayout<Value> {}

function radio_group<Value extends string | null>({ options, type = "inline", density, className, ...props }: RadioGroupProps<Value>) {
  return (
    <Primitive<Value> {...props} data-slot="radio-group" data-choice-type={type}
      className={state => cn("dc-choice-group", typeof className === "function" ? className(state) : className)}>
      {options.map(({ value, disabled, ...content }) => (
        <ChoiceOption key={JSON.stringify(value)} type={type} density={density} {...content}
          render_control={association => <Radio.Root {...association} data-slot="radio-group-item" className="dc-choice dc-radio" value={value} disabled={disabled}>
            {type !== "list" ? <Radio.Indicator className="dc-radio-indicator" /> : null}
          </Radio.Root>} />
      ))}
    </Primitive>
  );
}

export { radio_group as RadioGroup };
