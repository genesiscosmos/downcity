/** Web 浏览器服务商行：选择连接方式与展开参数独立，避免固定展示大块未使用输入区。 */
import { useState } from "react";
import type { BlockRendererUiComponents } from "@downcity/city/block/react";
import { WebProviderRow } from "./WebProviderRow.js";

/** 一个连接方式的参数与主选择，浏览器组共用单选名称。 */
interface WebBrowserProviderRowProps {
  /** 连接方式稳定枚举。 */ value: "local" | "cdp";
  /** 与后端选项对应的展示名称。 */ label: string;
  /** 当前能力的原生单选组名称。 */ group_name: string;
  /** 是否选中本连接方式。 */ selected: boolean;
  /** 写入或测试时禁止操作。 */ disabled: boolean;
  /** 本连接方式待保存的路径或地址。 */ input_value: string;
  /** 已保存的路径或地址，区别于正在编辑的草稿。 */ saved_value: string;
  /** 选择连接方式，不打开参数。 */ on_select(): void;
  /** 输入修改整页草稿。 */ on_value_change(value: string): void;
  /** 宿主统一行和输入组件。 */ components: BlockRendererUiComponents;
}

/** 参数只在配置区域展示；改变输入不改变当前连接方式。 */
export function WebBrowserProviderRow(props: WebBrowserProviderRowProps) {
  const [expanded, set_expanded] = useState(false);
  const { Input } = props.components;
  // 本机可自动发现，远程连接需要已保存的地址。清空地址时立即停止接受新的选择。
  const configured = props.saved_value.trim() && props.input_value.trim() ? true : props.value === "local" ? undefined : false;
  return <WebProviderRow value={props.value} label={props.label} group_name={props.group_name} selected={props.selected} disabled={props.disabled}
    configured={configured} icon={configured === false ? "add" : "edit"} expanded={expanded} action={expanded ? "收起" : "配置"} on_select={props.on_select} on_toggle={() => set_expanded((value) => !value)} components={props.components}>
    <label style={{ display: "flex", flexDirection: "column", gap: ".5rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{props.value === "local" ? "Chrome 路径" : "CDP 地址"}
      <Input fill value={props.input_value} disabled={props.disabled} placeholder={props.value === "local" ? "留空自动发现" : "http://host:port"} on_value_change={props.on_value_change} />
    </label>
  </WebProviderRow>;
}
