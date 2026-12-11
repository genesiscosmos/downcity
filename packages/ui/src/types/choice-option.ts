/** Shared presentation and data contracts for independent checkboxes and selection groups. */
import type { ReactNode } from "react";

/** How a choice is laid out; selection semantics are independent of its type. */
export type ChoiceType = "inline" | "item" | "block" | "list";

/** Vertical density for the compact item presentation. */
export type ChoiceDensity = "compact" | "comfortable";

/** Accessible title and optional content rendered by a choice row. */
export interface ChoiceContent {
  /** Visible title and default accessible name. */
  label: string;
  /** Supporting copy below the title; wraps at the available width. */
  description?: string;
  /** Decorative content before the title. Do not put interactive elements here. */
  icon?: ReactNode;
  /** Independent trailing action. Use a non-submit button when inside a form. */
  action?: ReactNode;
}

/** One selectable entry in the group. */
export interface ChoiceOption<Value extends string | null = string> extends ChoiceContent {
  /** Unique value within the group. A radio group can explicitly offer a null option. */
  value: Value;
  /** Prevent selection of this option; its separate action remains independent. */
  disabled?: boolean;
}

/** Presentation shared by radio and checkbox groups. */
export interface ChoiceGroupLayout<Value extends string | null> {
  /** Ordered choices; values must be unique within the group. */
  options: readonly ChoiceOption<Value>[];
  /** Layout for every option. Defaults to the inline marker and label. */
  type?: ChoiceType;
  /** Minimum height and text size of item rows; defaults to compact. */
  density?: ChoiceDensity;
}
