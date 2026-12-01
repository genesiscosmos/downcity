/** Web 服务商共用行：原生单选负责当前使用，独立配置按钮展开参数；两种操作互不触发。 */
import { useId, type ReactNode, type Ref } from "react";
import type { PowerRendererUiComponents } from "@downcity/city/power/react";

/** 服务商列表行属性，只有展开区拥有字段内边距，避免 Section 与 Group 重复包裹。 */
interface WebProviderRowProps {
  /** 服务商持久枚举，亦用于稳定行身份。 */ value: string;
  /** 用户可见的简短服务商名称。 */ label: string;
  /** 当前分类所有单选控件共用的名称，不与其他挂载页串组。 */ group_name: string;
  /** 当前草稿是否选用该服务商，不代表已保存。 */ selected: boolean;
  /** 保存和测试期间禁用选择与配置。 */ disabled?: boolean;
  /** 当前是否展示该服务商的参数。 */ expanded?: boolean;
  /** 轻量状态文字；不使用标签底色。 */ status?: string;
  /** 必要的一行说明，仅按需出现。 */ description?: ReactNode;
  /** 配置入口文案；无参数的服务商不显示入口。 */ action?: string;
  /** 选择本服务商，只更新草稿。 */ on_select(): void;
  /** 独立展开或收起，不改变单选值。 */ on_toggle?(): void;
  /** 保存或取消折叠时恢复焦点的原生按钮。 */ action_ref?: Ref<HTMLButtonElement>;
  /** 展开区内容，不增加重复标题或背景。 */ children?: ReactNode;
  /** 统一设置行与行内排列组件。 */ components: PowerRendererUiComponents;
}

/** 名称与单选关联，配置按钮保持原生键盘及展开语义。 */
export function WebProviderRow(props: WebProviderRowProps) {
  const { Row, Inline } = props.components;
  const identity = useId();
  const input_id = `${identity}-provider`;
  const panel_id = `${identity}-config`;
  return <div data-web-provider={props.value}>
    <Row leading={<input id={input_id} type="radio" name={props.group_name} value={props.value} checked={props.selected} disabled={props.disabled}
      onChange={props.on_select} style={{ width: "1rem", height: "1rem", margin: 0, accentColor: "var(--foreground)", cursor: props.disabled ? "default" : "pointer" }} />}
      label={<label htmlFor={input_id} style={{ cursor: props.disabled ? "default" : "pointer" }}>{props.label}</label>}
      description={props.description}
      trailing={props.status || props.action ? <Inline>
        {props.status ? <span data-web-provider-status="" style={{ fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{props.status}</span> : null}
        {props.action ? <button ref={props.action_ref} type="button" disabled={props.disabled} aria-label={`${props.label}，${props.action}`}
          aria-expanded={props.expanded ?? false} aria-controls={props.expanded ? panel_id : undefined} onClick={props.on_toggle}
          style={{ appearance: "none", border: 0, background: "none", padding: ".25rem .375rem", margin: 0, borderRadius: "var(--radius-control, .375rem)", font: "inherit", fontSize: "var(--text-xs, .75rem)", color: "var(--foreground)", cursor: props.disabled ? "default" : "pointer", opacity: props.disabled ? .5 : 1 }}>{props.action}</button> : null}
      </Inline> : undefined} />
    {props.expanded ? <section id={panel_id} aria-label={`${props.label} 配置`} style={{ display: "flex", flexDirection: "column", gap: ".75rem", minWidth: 0, padding: "0 .875rem .875rem" }}>{props.children}</section> : null}
  </div>;
}
