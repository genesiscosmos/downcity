/** Data and trigger contracts shared by both Select interaction modes. */
import type { AriaAttributes, ReactElement, ReactNode, Ref } from "react";
import type { DowncityButtonVariant } from "./components";
import type { FieldSizing } from "./field";

/** One choice; its value is unique across the whole Select, including groups. */
export interface SelectOption {
  /** Stable key used for selection and form submission. An empty string is selectable but fails native required validation. */
  value: string;
  /** User-visible name used for typeahead and optional search. */
  label: string;
  /** Optional secondary line, also matched in search. */
  description?: string;
  /** Decorative leading content, shown in the list and the default trigger. */
  icon?: ReactNode;
  /** Keep this option visible but exclude it from selection and form submission. */
  disabled?: boolean;
}

/** A labelled list section shown in the supplied order. */
export interface SelectOptionGroup {
  /** Visible and accessible name for this section. */
  label: string;
  /** Options in this section; values are unique across all sections. */
  options: readonly SelectOption[];
}

/** Single selection with an optional search input. */
export interface SelectProps extends FieldSizing, Pick<AriaAttributes, "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid" | "aria-required"> {
  /** Ordered choices, optionally organized into labelled sections. */
  options: readonly (SelectOption | SelectOptionGroup)[];
  /** Controlled key; null, missing keys, and disabled options leave the selection empty. An available empty-string key selects its option. */
  value?: string | null;
  /** Initial key restored on form reset; it becomes selectable whenever a matching enabled option exists. */
  defaultValue?: string | null;
  /** Called with the exact key when the user selects a different available option, including an empty string. */
  on_value_change?: (value: string) => void;
  /** Add search by label and description without changing the selection. */
  searchable?: boolean;
  /** Text shown in the default trigger when no choice is selected. */
  placeholder?: string;
  /** Label and placeholder of the optional search input. */
  search_placeholder?: string;
  /** Message shown when the list is empty or search has no matches. */
  empty_message?: string;
  /** Shared Button variant for the built-in trigger; defaults to the filled default variant. A custom trigger owns its own style. */
  trigger_variant?: DowncityButtonVariant;
  /** Custom trigger element that forwards button props and ref to its DOM node. */
  trigger?: ReactElement;
  /** DOM ID forwarded to the focusable trigger, for a label’s htmlFor association. */
  id?: string;
  /** Reference to the focusable trigger button. */
  ref?: Ref<HTMLButtonElement>;
  /** Prevent opening and changing the selection. */
  disabled?: boolean;
  /** Require a choice when submitting the form. */
  required?: boolean;
  /** Field name used in native form submission. */
  name?: string;
  /** ID of the owning form when rendered outside the form. */
  form?: string;
  /** Preferred popup side, adjusted if there is insufficient room. */
  side?: "top" | "bottom";
  /** Popup alignment relative to the trigger; defaults to start. */
  align?: "start" | "center" | "end";
  /** Layout classes applied to the trigger; the built-in trigger follows the shared Button appearance. */
  className?: string;
}
