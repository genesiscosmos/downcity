"use client";

/**
 * 由按钮打开的搜索单选浮层。
 * Base UI Combobox 负责筛选、上下键导航、Enter 提交、Esc 关闭及焦点恢复；
 * 复用 dc-field、dc-select 与 Popover 皮肤，Portal 挂载在最近的 ThemeContainer。
 */

import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon } from "lucide-react";
import { useRef } from "react";

import type { SearchSelectItem, SearchSelectProps } from "../types/search-select";
import { use_theme_portal_container } from "./theme-container";

/** 名称和说明均可搜索；空白查询展示完整列表。 */
function matches_query(item: SearchSelectItem, query: string) {
  return `${item.label} ${item.description ?? ""}`.toLowerCase().includes(query.trim().toLowerCase());
}

/** 按稳定标识比较候选项，允许调用方重新构造列表。 */
function is_same_item(item: SearchSelectItem, value: SearchSelectItem) {
  return item.value === value.value;
}

/** 自定义触发器保留宿主尺寸和文案，候选列表使用统一的 SDK 行样式。 */
function search_select({
  items,
  value,
  on_value_change,
  trigger,
  search_placeholder,
  empty_message,
  disabled,
  side = "bottom",
  align = "start",
}: SearchSelectProps) {
  const theme_container = use_theme_portal_container();
  const input_ref = useRef<HTMLInputElement>(null);
  const selected_item = items.find((item) => item.value === value) ?? null;

  return (
    <Combobox.Root<SearchSelectItem>
      items={items}
      value={selected_item}
      onValueChange={(item) => { if (item) on_value_change(item.value); }}
      isItemEqualToValue={is_same_item}
      filter={matches_query}
      disabled={disabled}
      autoHighlight
    >
      <Combobox.Trigger render={trigger} />
      <Combobox.Portal container={theme_container}>
        <Combobox.Positioner side={side} align={align} sideOffset={4} className="dc-select-positioner">
          <Combobox.Popup
            data-slot="search-select-content"
            data-surface="floating"
            initialFocus={input_ref}
            className="dc-container dc-popover dc-floating-instant max-h-[var(--available-height)] max-w-[var(--available-width)]"
          >
            <div className="dc-container-section">
              <Combobox.Input
                ref={input_ref}
                data-slot="search-select-input"
                data-control-size="default"
                className="dc-field dc-field-input"
                placeholder={search_placeholder}
                aria-label={search_placeholder}
              />
            </div>
            <Combobox.Empty className="px-3 text-xs text-muted-foreground [&:not(:empty)]:py-3">
              {empty_message}
            </Combobox.Empty>
            <Combobox.List className="dc-container-section dc-container-scroll dc-select-list max-h-64">
              {(item: SearchSelectItem, index: number) => (
                <Combobox.Item
                  key={item.value}
                  value={item}
                  index={index}
                  data-slot="search-select-item"
                  data-description={item.description ? "" : undefined}
                  className="dc-select-item"
                >
                  {item.icon ? <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{item.icon}</span> : null}
                  <span className="dc-select-item-body">
                    <span className="dc-select-item-text">{item.label}</span>
                    {item.description ? <span className="dc-select-description" title={item.description}>{item.description}</span> : null}
                  </span>
                  <Combobox.ItemIndicator className="dc-select-item-indicator">
                    <CheckIcon />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

export { search_select as SearchSelect };
export type { SearchSelectItem, SearchSelectProps } from "../types/search-select";
