"use client";
/** 筛选菜单与可嵌入已有 Menu 的筛选项共享选择、子菜单及清除行为。 */

import { Fragment } from "react";
import { TbFilter, TbFilterFilled } from "react-icons/tb";
import type { FilterMenuProps } from "../types/filter-menu";
import { Button } from "./button";
import { Menu } from "./menu";

/** 复用 Menu 的单选与子菜单，连续选择不收起；字段联动由宿主处理。 */
function FilterMenuRoot<T extends Record<string, string>>({ label, ...items }: FilterMenuProps<T>) {
  const active = has_filters(items);
  return <Menu>
    <Menu.Trigger asChild><Button size="icon" aria-label={label} title={label}>
      {active ? <TbFilterFilled /> : <TbFilter />}
    </Button></Menu.Trigger>
    <Menu.Content align="end" className="w-56">
      <FilterMenuItems {...items} />
    </Menu.Content>
  </Menu>;
}

type ItemsProps<T extends Record<string, string>> = Omit<FilterMenuProps<T>, "label">;

function has_filters<T extends Record<string, string>>({ groups, value, default_value }: ItemsProps<T>) {
  return groups.some(({ key }) => value[key] !== default_value[key]);
}

/** 由宿主提供触发器和浮层；清除时仅重置 groups 对应的筛选表单。 */
function FilterMenuItems<T extends Record<string, string>>(props: ItemsProps<T>) {
  const { clear_label, clear_icon, value, default_value, groups, on_value_change } = props;
  return <>
    {groups.map((group, index) => {
      const { key, options } = group;
      const items = <Menu.RadioGroup aria-label={group.label} value={value[key]}
        onValueChange={next => on_value_change({ ...value, [key]: next }, key)}>
        {options.map(option => <Menu.RadioItem key={option.value} value={option.value}
          disabled={group.disabled || option.disabled} closeOnClick={false}>
          <span className="min-w-0 truncate" title={option.title}>{option.label}</span>
        </Menu.RadioItem>)}
      </Menu.RadioGroup>;
      return <Fragment key={String(key)}>
        {index > 0 && (group.display !== "submenu" || groups[index - 1]?.display !== "submenu") && <Menu.Separator />}
        {group.display === "submenu" ? <Menu.Submenu>
          <Menu.Submenu.Trigger inset={!group.icon} current_value={options.find(option => option.value === value[key])?.label}
            data-filter-active={value[key] !== default_value[key] || undefined}
            disabled={group.disabled || !options.length}>{group.icon}{group.label}</Menu.Submenu.Trigger>
          <Menu.Submenu.Content className="w-56">{items}</Menu.Submenu.Content>
        </Menu.Submenu> : items}
      </Fragment>;
    })}
    {has_filters(props) && <>
      {groups.at(-1)?.display !== "submenu" && <Menu.Separator />}
      <Menu.Item inset={!clear_icon} closeOnClick={false} onClick={() => on_value_change(default_value)}>
        {clear_icon}{clear_label}
      </Menu.Item>
    </>}
  </>;
}

export const FilterMenu = Object.assign(FilterMenuRoot, { Items: FilterMenuItems });
