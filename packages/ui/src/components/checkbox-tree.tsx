"use client";

/** Hierarchical selection using SDK Checkbox. The host stores leaves; every branch is derived. */
import { useId } from "react";

import type { CheckboxTreeItem, CheckboxTreeProps } from "../types/checkbox-tree";
import { Checkbox } from "./checkbox";
import { Label } from "./label";

/** Selection and availability projected onto one rendered row. */
interface CheckboxTreeRow {
  /** Original item identity and label. */
  item: CheckboxTreeItem;
  /** Derived descendants; undefined means this row is a leaf. */
  children?: readonly CheckboxTreeRow[];
  /** Whether all eligible descendants, or this leaf, are selected. */
  checked: boolean;
  /** Whether the branch contains both checked and unchecked descendants. */
  mixed: boolean;
  /** Whether the row cannot change due to its ancestry or lack of selectable descendants. */
  disabled: boolean;
}

/** Summarize selectable children in one pass; read-only branches still show their stored state. */
function derive_row(item: CheckboxTreeItem, value: ReadonlySet<string>, inherited_disabled: boolean): CheckboxTreeRow {
  const disabled = inherited_disabled || Boolean(item.disabled);
  if (!item.children) return { item, disabled, checked: value.has(item.id), mixed: false };

  const children = item.children.map(child => derive_row(child, value, disabled));
  const selectable = children.filter(child => !child.disabled);
  const scope = selectable.length ? selectable : children;
  const checked = scope.length > 0 && scope.every(child => child.checked);
  return {
    item, children, checked,
    disabled: disabled || !selectable.length,
    mixed: !checked && scope.some(child => child.checked || child.mixed),
  };
}

/** Visit descendant leaves in display order, optionally excluding disabled subtrees. */
function visit_leaves(row: CheckboxTreeRow, visit: (id: string) => void, selectable_only: boolean) {
  if (selectable_only && row.disabled) return;
  if (row.children) {
    for (const child of row.children) visit_leaves(child, visit, selectable_only);
  } else {
    visit(row.item.id);
  }
}

function checkbox_tree_item({ row, toggle_row }: {
  /** Projected item and descendants for this render. */
  row: CheckboxTreeRow;
  /** Apply a change to one leaf or a whole branch. */
  toggle_row: (row: CheckboxTreeRow) => void;
}) {
  const id = useId();
  const label_id = `${id}-label`;
  return (
    <li>
      <div className="dc-checkbox-tree-row" data-disabled={row.disabled ? "" : undefined}>
        <Checkbox
          id={id}
          aria-labelledby={label_id}
          checked={row.checked}
          indeterminate={row.mixed}
          disabled={row.disabled}
          onCheckedChange={() => toggle_row(row)}
        />
        <Label id={label_id} htmlFor={id}>{row.item.label}</Label>
      </div>
      {row.children?.length ? (
        <ul role="list" className="dc-checkbox-tree-list dc-checkbox-tree-branch">
          {render_rows(row.children, toggle_row)}
        </ul>
      ) : null}
    </li>
  );
}

const CheckboxTreeNode = checkbox_tree_item;

function render_rows(rows: readonly CheckboxTreeRow[], toggle_row: (row: CheckboxTreeRow) => void) {
  return rows.map(row => <CheckboxTreeNode key={row.item.id} row={row} toggle_row={toggle_row} />);
}

function checkbox_tree({ items, value, on_value_change, disabled = false, className, ...aria }: CheckboxTreeProps) {
  const selected = new Set(value);
  const rows = items.map(item => derive_row(item, selected, disabled));

  function toggle_row(row: CheckboxTreeRow) {
    if (row.disabled) return;
    const next = new Set(selected);
    visit_leaves(row, id => { if (row.checked) next.delete(id); else next.add(id); }, true);
    const output: string[] = [];
    for (const root of rows) visit_leaves(root, id => { if (next.has(id)) output.push(id); }, false);
    on_value_change(output);
  }

  return (
    <div role="group" aria-disabled={disabled || undefined} data-slot="checkbox-tree" className={className} {...aria}>
      <ul role="list" className="dc-checkbox-tree-list">{render_rows(rows, toggle_row)}</ul>
    </div>
  );
}

export { checkbox_tree as CheckboxTree };
