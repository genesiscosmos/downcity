"use client";
/** 生成器维度选择，复用公共 Select 的键盘导航、主题与 Portal 生命周期。 */
import {Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem} from "@downcity/ui";
import type {PinSelectProps} from "../../types/react_editor";
export function PinSelect({label, names, value, on_change}: PinSelectProps) {
  return <Select value={value} onValueChange={next => on_change(next ?? "")}>
    <SelectTrigger aria-label={label}><SelectValue>{value || `${label}随机`}</SelectValue></SelectTrigger>
    <SelectContent><SelectGroup>
      <SelectItem value="">{label}随机</SelectItem>
      {names.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
    </SelectGroup></SelectContent>
  </Select>;
}
