"use client";

/** One data-driven Select. Base UI owns input, keyboard navigation and form submission. */
import { Combobox } from "@base-ui/react/combobox";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useMemo, useRef, type ReactNode } from "react";

import { cn } from "../lib/utils";
import type { SelectOption, SelectProps } from "../types/select";
import { use_theme_portal_container } from "./theme-container";

/** Keep ungrouped options in order alongside explicitly labelled sections. */
function group_options(options: SelectProps["options"]) {
  const groups: Array<{
    /** Display label; an empty label denotes an unlabelled run. */
    label: string;
    /** Ordered entries consumed by Base UI's collection. */
    items: readonly SelectOption[];
  }> = [];
  let unlabelled: SelectOption[] = [];
  for (const option of options) {
    if ("options" in option) {
      groups.push({ label: option.label, items: option.options });
      unlabelled = [];
    } else {
      if (!unlabelled.length) groups.push({ label: "", items: unlabelled });
      unlabelled.push(option);
    }
  }
  return groups.filter(group => group.items.length);
}

/** The same option text and leading icon render in both primitive lists. */
function option_content(option: SelectOption, label: ReactNode) {
  return (
    <>
      {option.icon ? <span className="dc-select-option-icon" aria-hidden="true">{option.icon}</span> : null}
      <span className="dc-select-item-body">
        {label}
        {option.description ? <span className="dc-select-description" title={option.description}>{option.description}</span> : null}
      </span>
    </>
  );
}

function matches_query(option: SelectOption, query: string) {
  return `${option.label} ${option.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase());
}

function same_option(a: SelectOption, b: SelectOption) {
  return a.value === b.value;
}

/** Plain and searchable modes share geometry, appearance and public string values. */
function select({
  options, value, defaultValue, on_value_change, searchable, placeholder, search_placeholder = "Search options",
  empty_message = "No matching options", trigger, control_size = "default", className, side = "bottom", align = "start",
  disabled, required, name, form, ...trigger_props
}: SelectProps) {
  const theme_container = use_theme_portal_container();
  const search_input = useRef<HTMLInputElement>(null);
  const search_popup = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => group_options(options), [options]);
  const items_by_value = useMemo(() => new Map(groups.flatMap(group => group.items.map(item => [item.value, item] as const))), [groups]);
  const positioner = { positionMethod: "fixed", side, align, sideOffset: 6, className: "dc-select-positioner" } as const;
  const popup = { "data-slot": "select-content", "data-surface": "floating", className: "dc-select-popup dc-floating-instant" };
  const root_props = { disabled, required, name, form, modal: false } as const;
  const button_props = {
    ...trigger_props,
    render: trigger,
    "data-slot": "select-trigger",
    "data-control-size": control_size,
    className: cn(!trigger && "dc-field dc-field-trigger dc-select-trigger", className),
  };

  const render_selection = (item: SelectOption | undefined | null) => (
    <span className="dc-select-value" data-placeholder={!item || undefined}>
      {item?.icon ? <span className="dc-select-option-icon" aria-hidden="true">{item.icon}</span> : null}
      <span className="dc-select-item-text">{item?.label ?? placeholder}</span>
    </span>
  );
  const caret = <span className="dc-select-icon" aria-hidden="true"><ChevronDownIcon /></span>;

  if (searchable) {
    return (
      <Combobox.Root<SelectOption>
        {...root_props}
        items={groups}
        value={value === undefined ? undefined : value === null ? null : items_by_value.get(value) ?? null}
        defaultValue={defaultValue == null ? null : items_by_value.get(defaultValue) ?? null}
        itemToStringLabel={item => item.label}
        itemToStringValue={item => item.value}
        isItemEqualToValue={same_option}
        filter={matches_query}
        autoHighlight
        onValueChange={item => { if (item) on_value_change?.(item.value); }}
      >
        <Combobox.Trigger {...button_props}>
          {trigger ? undefined : <><Combobox.Value>{render_selection}</Combobox.Value>{caret}</>}
        </Combobox.Trigger>
        <Combobox.Portal container={theme_container}>
          <Combobox.Positioner {...positioner}>
            <Combobox.Popup {...popup} ref={search_popup} initialFocus={interaction => {
              // Touch users can scroll the list before opening the keyboard.
              const target = interaction === "touch" ? search_popup.current : search_input.current;
              target?.focus({ preventScroll: true });
              return false;
            }}>
              <Combobox.Input ref={search_input} data-slot="select-search" data-control-size="default" className="dc-select-search dc-field dc-field-input" placeholder={search_placeholder} aria-label={search_placeholder} />
              <Combobox.Empty className="dc-select-empty">{empty_message}</Combobox.Empty>
              <Combobox.List className="dc-select-list">
                {(group: (typeof groups)[number], index: number) => (
                  <Combobox.Group key={index} items={group.items} className="dc-select-group">
                    {group.label ? <Combobox.GroupLabel className="dc-select-label">{group.label}</Combobox.GroupLabel> : null}
                    <Combobox.Collection>
                      {(item: SelectOption) => (
                        <Combobox.Item key={item.value} value={item} disabled={item.disabled} data-slot="select-item" data-description={item.description ? "" : undefined} className="dc-select-item">
                          {option_content(item, <span className="dc-select-item-text">{item.label}</span>)}
                          <Combobox.ItemIndicator className="dc-select-item-indicator"><CheckIcon /></Combobox.ItemIndicator>
                        </Combobox.Item>
                      )}
                    </Combobox.Collection>
                  </Combobox.Group>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    );
  }

  return (
    <SelectPrimitive.Root<string> {...root_props} items={groups} value={value} defaultValue={defaultValue ?? null} onValueChange={item => { if (item !== null) on_value_change?.(item); }}>
      <SelectPrimitive.Trigger {...button_props}>
        {trigger ? undefined : <><SelectPrimitive.Value>{(key: string | null) => render_selection(key === null ? null : items_by_value.get(key))}</SelectPrimitive.Value>{caret}</>}
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={theme_container}>
        <SelectPrimitive.Positioner {...positioner} alignItemWithTrigger={false}>
          <SelectPrimitive.Popup {...popup}>
            <SelectPrimitive.List className="dc-select-list">
              {groups.map((group, index) => (
                <SelectPrimitive.Group key={index} className="dc-select-group">
                  {group.label ? <SelectPrimitive.GroupLabel className="dc-select-label">{group.label}</SelectPrimitive.GroupLabel> : null}
                  {group.items.map(item => (
                    <SelectPrimitive.Item key={item.value} value={item.value} disabled={item.disabled} data-slot="select-item" data-description={item.description ? "" : undefined} className="dc-select-item">
                      {option_content(item, <SelectPrimitive.ItemText className="dc-select-item-text">{item.label}</SelectPrimitive.ItemText>)}
                      <SelectPrimitive.ItemIndicator className="dc-select-item-indicator"><CheckIcon /></SelectPrimitive.ItemIndicator>
                    </SelectPrimitive.Item>
                  ))}
                </SelectPrimitive.Group>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export { select as Select };
