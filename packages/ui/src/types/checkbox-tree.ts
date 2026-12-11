/** Public data model for a controlled hierarchy of checkboxes. */
import type { AriaAttributes } from "react";

/** One independently selectable leaf or a branch with a derived state. */
export interface CheckboxTreeItem {
  /** Stable identifier, unique across the entire tree. Only leaf IDs become selected values. */
  id: string;
  /** Visible label and accessible name for this item. */
  label: string;
  /** Prevent changes to this item and its descendants, including from an enabled ancestor. */
  disabled?: boolean;
  /** Child items in display order. Omit for a leaf; an empty branch has no selectable items. */
  children?: readonly CheckboxTreeItem[];
}

/** Controlled selection. Branch states are derived from the selected leaves. */
export interface CheckboxTreeProps extends Pick<AriaAttributes, "aria-label" | "aria-labelledby" | "aria-describedby"> {
  /** Ordered top-level nodes, each with any number of nested levels. */
  items: readonly CheckboxTreeItem[];
  /** Currently selected leaf IDs. Disabled leaves can retain an existing selection. */
  value: readonly string[];
  /** Receives the next selection in display order, containing only leaf IDs. */
  on_value_change: (value: string[]) => void;
  /** Prevent edits to the entire tree without clearing its selection. */
  disabled?: boolean;
  /** Optional classes on the outer group for host layout. */
  className?: string;
}
