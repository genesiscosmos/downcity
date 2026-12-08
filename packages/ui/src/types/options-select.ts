/** Controlled options-array select contract; Base UI details stay within the SDK. */
import type { AriaAttributes } from "react";
import type { Select as SelectPrimitive } from "@base-ui/react/select";
import type { FieldSizing } from "./field";

/** One stable value and its accessible display label. */
export interface SelectOption {
  /** Stable string submitted as the selected value. */
  value: string;
  /** Visible and accessible label rendered by the trigger and menu. */
  label: string;
  /** Prevent selection while keeping the option visible. */
  disabled?: boolean;
}

/** Single-selection field backed by the SDK Select primitives. */
export interface OptionsSelectProps extends Omit<SelectPrimitive.Root.Props<string>, "items" | "onValueChange">, FieldSizing {
  /** Accessible name forwarded to the focusable trigger. */
  "aria-label"?: AriaAttributes["aria-label"];
  /** IDs of elements labelling the focusable trigger. */
  "aria-labelledby"?: AriaAttributes["aria-labelledby"];
  /** IDs of supplementary descriptions associated with the trigger. */
  "aria-describedby"?: AriaAttributes["aria-describedby"];
  /** Validation state forwarded to the trigger and shared field skin. */
  "aria-invalid"?: AriaAttributes["aria-invalid"];
  /** Controlled selected value; it must match an option value when selected. */
  value: string;
  /** Ordered menu options, including their labels and disabled states. */
  options: SelectOption[];
  /** Called with a non-null selected value after keyboard or pointer selection. */
  on_value_change(value: string): void;
  /** Additional trigger layout classes; popup styling remains owned by the SDK. */
  className?: string;
  /** Menu alignment relative to the trigger; defaults to start. */
  align?: "start" | "center" | "end";
}
