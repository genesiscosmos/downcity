"use client";

import { Fragment } from "react";
import { TbFilter, TbFilterFilled } from "react-icons/tb";
import type { FilterMenuProps } from "../types/filter-menu";
import { Button } from "./button";
import { Menu } from "./menu";

/** 复用 Menu 的单选与子菜单，连续选择不收起；字段联动由宿主处理。 */
export function FilterMenu<T extends Record<string, string>>({ label, clear_label, value, default_value, groups, on_value_change }: FilterMenuProps<T>) {
  const active = groups.some(({ key }) => value[key] !== default_value[key]);
  return <Menu>
    <Menu.Trigger asChild><Button size="icon" aria-label={label} title={label}>
      {active ? <TbFilterFilled /> : <TbFilter />}
    </Button></Menu.Trigger>
    <Menu.Content align="end" className="w-56">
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
            <Menu.Submenu.Trigger inset current_value={options.find(option => option.value === value[key])?.label}
              disabled={group.disabled || !options.length}>{group.label}</Menu.Submenu.Trigger>
            <Menu.Submenu.Content className="w-56">{items}</Menu.Submenu.Content>
          </Menu.Submenu> : items}
        </Fragment>;
      })}
      {active && <>
        <Menu.Separator />
        <Menu.Item inset closeOnClick={false} onClick={() => on_value_change(default_value)}>{clear_label}</Menu.Item>
      </>}
    </Menu.Content>
  </Menu>;
}
