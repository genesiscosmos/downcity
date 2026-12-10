"use client";
/** 生成器维度选择，复用公共 Select 的键盘导航、主题与 Portal 生命周期。 */
import {Select} from "@downcity/ui";
import type {PinSelectProps} from "../../types/react_editor";
export function PinSelect({label, names, value, on_change}: PinSelectProps) {
  return <Select
    aria-label={label}
    value={value}
    options={[{value: "", label: `${label}随机`}, ...names.map(name => ({value: name, label: name}))]}
    on_value_change={on_change}
  />;
}
