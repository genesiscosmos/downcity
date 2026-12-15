"use client";

/** A single string selection across plain and searchable lists. Base UI owns navigation and native form controls. */
import { Combobox } from "@base-ui/react/combobox";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/utils";
import type { SelectOption, SelectProps } from "../types/select";
import { button_variants } from "./button";
import { MenuItemShell, MenuScrollBody, MenuSurfaceFrame, menu_label_class_name } from "./menu-surface";
import { Panel } from "./panel";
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

/** The shared Menu shell draws the row. Each selection primitive retains its option role and ref. */
function option_props(item: SelectOption) {
  return {
    "data-slot": "select-item",
    "data-description": item.description ? "" : undefined,
    render: <MenuItemShell />,
    className: "dc-select-item",
  };
}

/** The same option text and leading icon render in both primitive lists. */
function option_content(option: SelectOption, label: ReactNode) {
  return (
    <>
      {option.icon ? <span className="dc-menu-check" aria-hidden="true">{option.icon}</span> : null}
      <span className="dc-select-item-body">
        {label}
        {option.description ? <span className="dc-select-description" title={option.description}>{option.description}</span> : null}
      </span>
    </>
  );
}

function matches_query(option: SelectOption | undefined, query: string) {
  return !!option && `${option.label} ${option.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase());
}

/** Map field sizing to the shared Button sizes used by the default trigger. */
const trigger_sizes = { compact: "compact", default: "default", large: "plus" } as const satisfies Record<NonNullable<SelectProps["control_size"]>, string>;

/** Plain and searchable modes share geometry, appearance and public string values. */
function select({
  options, value, defaultValue, on_value_change, searchable, placeholder, search_placeholder = "Search options",
  empty_message = "No matching options", trigger, trigger_variant = "default", control_size = "default", className, side = "bottom", align = "start",
  disabled, required, name, form, ...trigger_props
}: SelectProps) {
  const theme_container = use_theme_portal_container();
  const form_input = useRef<HTMLInputElement>(null);
  const search_input = useRef<HTMLInputElement>(null);
  const search_popup = useRef<HTMLDivElement>(null);
  const initial_value = useRef(defaultValue ?? null);
  const [local_value, set_local_value] = useState(initial_value.current);
  const controlled = value !== undefined;
  const groups = useMemo(() => group_options(options), [options]);
  const items_by_value = useMemo(() => new Map(groups.flatMap(group => group.items.map(item => [item.value, item] as const))), [groups]);
  const search_groups = useMemo(() => groups.map(group => ({
    label: group.label,
    items: group.items.map(item => item.value),
  })), [groups]);

  // Keep the requested key even when options are loading, removed, or disabled.
  // Both primitives receive only the current selectable key (or null).
  const available_option = (key: string | null) => {
    const item = key === null ? undefined : items_by_value.get(key);
    return item?.disabled ? undefined : item;
  };
  const selection = available_option(controlled ? value : local_value);
  const selected_value = selection?.value ?? null;
  const commit_selection = (key: string | null) => {
    if (disabled || key === null || key === selected_value || !available_option(key)) return;
    if (!controlled) set_local_value(key);
    on_value_change?.(key);
  };

  useEffect(() => {
    if (controlled) return;
    // Follow the native input's live form owner, including external forms and form ID changes.
    const scope = form_input.current?.getRootNode();
    if (!scope) return;
    let reset_timer: ReturnType<typeof setTimeout> | undefined;
    const reset = (event: Event) => {
      if (event.target !== form_input.current?.form) return;
      // Wait for native and React reset handlers to finish, including preventDefault().
      clearTimeout(reset_timer);
      reset_timer = setTimeout(() => {
        if (!event.defaultPrevented) set_local_value(initial_value.current);
      });
    };
    scope.addEventListener("reset", reset, true);
    return () => {
      scope.removeEventListener("reset", reset, true);
      clearTimeout(reset_timer);
    };
  }, [controlled]);
  const positioner = { positionMethod: "fixed", side, align, sideOffset: 6, className: "dc-select-positioner" } as const;
  // 分开复用 Menu.Surface 的外壳与滚动层，让搜索框保持固定、列表原语直接控制唯一滚动节点。
  const popup = { "data-slot": "select-content", render: <MenuSurfaceFrame />, className: "dc-select-popup dc-floating-instant" };
  const root_props = { disabled, required, name, form, modal: false, inputRef: form_input, value: selected_value, onValueChange: commit_selection } as const;
  // A selected empty string is empty for native validation, but has a visible option label.
  const placeholder_attribute = selection ? undefined : "";
  const button_props = {
    ...trigger_props,
    render: trigger,
    "data-slot": "select-trigger",
    "data-control-size": control_size,
    "data-placeholder": placeholder_attribute,
    ...(trigger ? { className } : {
      "data-variant": trigger_variant,
      className: cn(button_variants({ variant: trigger_variant, size: trigger_sizes[control_size] }), "dc-select-trigger max-w-full", className),
    }),
  };

  const leading_icon = selection?.icon ? <span data-icon="start" className="dc-select-trigger-icon" aria-hidden="true">{selection.icon}</span> : null;
  const selection_label = selection?.label ?? placeholder;
  const caret = <ChevronDownIcon data-icon="end" aria-hidden="true" />;

  if (searchable) {
    return (
      <Combobox.Root<string>
        {...root_props}
        items={search_groups}
        itemToStringLabel={key => items_by_value.get(key)?.label ?? key}
        filter={(key, query) => matches_query(items_by_value.get(key), query)}
        autoHighlight
      >
        <Combobox.Trigger {...button_props}>{trigger ? undefined : <>{leading_icon}<span className="dc-select-value" data-placeholder={placeholder_attribute}>{selection_label}</span>{caret}</>}</Combobox.Trigger>
        <Combobox.Portal container={theme_container}>
          <Combobox.Positioner {...positioner}>
            <Combobox.Popup {...popup} ref={search_popup} initialFocus={interaction => {
              // Touch users can scroll the list before opening the keyboard.
              const target = interaction === "touch" ? search_popup.current : search_input.current;
              target?.focus({ preventScroll: true });
              return false;
            }}>
              <Panel.Header>
                <Combobox.Input ref={search_input} data-slot="select-search" data-control-size="default" className="dc-field dc-field-input" placeholder={search_placeholder} aria-label={search_placeholder} />
                <Combobox.Empty className="dc-select-empty">{empty_message}</Combobox.Empty>
              </Panel.Header>
              <Combobox.List render={<MenuScrollBody />} className="dc-select-list">
                {(group: (typeof search_groups)[number], index: number) => (
                  <Combobox.Group key={index} items={group.items} className="dc-menu-group">
                    {group.label ? <Combobox.GroupLabel className={cn(menu_label_class_name, "dc-select-label")}>{group.label}</Combobox.GroupLabel> : null}
                    <Combobox.Collection>
                      {(key: string) => {
                        const item = items_by_value.get(key);
                        if (!item) return null;
                        return (
                          <Combobox.Item key={key} value={key} disabled={item.disabled} {...option_props(item)}>
                            <span className="dc-menu-check" aria-hidden>
                              <Combobox.ItemIndicator className="dc-menu-radio-dot">{null}</Combobox.ItemIndicator>
                            </span>
                            {option_content(item, <span className="dc-select-item-text">{item.label}</span>)}
                          </Combobox.Item>
                        );
                      }}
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
    <SelectPrimitive.Root<string> {...root_props} items={groups}>
      <SelectPrimitive.Trigger {...button_props}>
        {trigger ? undefined : <>{leading_icon}<SelectPrimitive.Value className="dc-select-value" data-placeholder={placeholder_attribute}>{selection_label}</SelectPrimitive.Value>{caret}</>}
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={theme_container}>
        <SelectPrimitive.Positioner {...positioner} alignItemWithTrigger={false}>
          <SelectPrimitive.Popup {...popup}>
            {!groups.length ? <div className="dc-select-empty" role="status">{empty_message}</div> : null}
            <SelectPrimitive.List render={<MenuScrollBody />} className="dc-select-list">
              {groups.map((group, index) => (
                <SelectPrimitive.Group key={index} className="dc-menu-group">
                  {group.label ? <SelectPrimitive.GroupLabel className={cn(menu_label_class_name, "dc-select-label")}>{group.label}</SelectPrimitive.GroupLabel> : null}
                  {group.items.map(item => (
                    <SelectPrimitive.Item key={item.value} value={item.value} disabled={item.disabled} {...option_props(item)}>
                      <span className="dc-menu-check" aria-hidden>
                        <SelectPrimitive.ItemIndicator className="dc-menu-radio-dot">{null}</SelectPrimitive.ItemIndicator>
                      </span>
                      {option_content(item, <SelectPrimitive.ItemText className="dc-select-item-text">{item.label}</SelectPrimitive.ItemText>)}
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
