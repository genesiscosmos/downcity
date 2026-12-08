/** Web 服务商共用行：宿主单选负责当前使用，共享按钮展开参数；两种操作互不触发。 */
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
  const { Row, Inline, Radio, Button, Status } = props.components;
  const identity = useId();
  const input_id = `${identity}-provider`;
  const panel_id = `${identity}-config`;
  return <div data-web-provider={props.value}>
    <Row leading={<Radio id={input_id} name={props.group_name} value={props.value} checked={props.selected} disabled={props.disabled} on_select={props.on_select} />}
      label={<label htmlFor={input_id}>{props.label}</label>}
      description={props.description}
      trailing={props.status || props.action ? <Inline>
        {props.status ? <Status>{props.status}</Status> : null}
        {props.action ? <Button button_ref={props.action_ref} size="compact" disabled={props.disabled} aria_label={`${props.label}，${props.action}`}
          aria_expanded={props.expanded ?? false} aria_controls={props.expanded ? panel_id : undefined} on_click={props.on_toggle}>{props.action}</Button> : null}
      </Inline> : undefined} />
    {props.expanded ? <section id={panel_id} aria-label={`${props.label} 配置`} style={{ display: "flex", flexDirection: "column", gap: ".75rem", minWidth: 0, padding: "0 .875rem .875rem" }}>{props.children}</section> : null}
  </div>;
}
