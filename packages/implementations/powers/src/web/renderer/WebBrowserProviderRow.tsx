/** Web 浏览器服务商行：选择连接方式与展开参数独立，避免固定展示大块未使用输入区。 */
import { useState } from "react";
import type { PowerRendererUiComponents } from "@downcity/city/power/react";
import { WebProviderRow } from "./WebProviderRow.js";

/** 一个连接方式的参数与主选择，同一页共用列表和组名。 */
interface WebBrowserProviderRowProps {
  /** 连接方式稳定枚举。 */ value: "local" | "cdp";
  /** 与后端选项对应的展示名称。 */ label: string;
  /** 当前分类的原生单选组名称。 */ group_name: string;
  /** 是否选中本连接方式。 */ selected: boolean;
  /** 写入或测试时禁止操作。 */ disabled: boolean;
  /** 本连接方式待保存的路径或地址。 */ input_value: string;
  /** 选择连接方式，不打开参数。 */ on_select(): void;
  /** 输入修改当前分类草稿。 */ on_value_change(value: string): void;
  /** 宿主统一行和输入组件。 */ components: PowerRendererUiComponents;
}

/** 参数只在配置区域展示；改变输入不改变当前连接方式。 */
export function WebBrowserProviderRow(props: WebBrowserProviderRowProps) {
  const [expanded, set_expanded] = useState(false);
  const { Input } = props.components;
  return <WebProviderRow value={props.value} label={props.label} group_name={props.group_name} selected={props.selected} disabled={props.disabled}
    expanded={expanded} action={expanded ? "收起" : "配置"} on_select={props.on_select} on_toggle={() => set_expanded((value) => !value)} components={props.components}>
    <label style={{ display: "flex", flexDirection: "column", gap: ".5rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{props.value === "local" ? "Chrome 路径" : "CDP 地址"}
      <Input fill value={props.input_value} disabled={props.disabled} placeholder={props.value === "local" ? "留空自动发现" : "http://host:port"} on_value_change={props.on_value_change} />
    </label>
  </WebProviderRow>;
}
