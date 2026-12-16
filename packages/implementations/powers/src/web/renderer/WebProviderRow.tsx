/** Web 服务商共用行：宿主单选负责当前使用，共享按钮展开参数；两种操作互不触发。 */
import { useId, type ReactNode, type Ref } from "react";
import type { PowerRendererButtonProps, PowerRendererUiComponents } from "@downcity/city/power/react";

/** 只有已保存的显式配置显示圆点；自动发现和免配置选项没有标记。 */
const configured_dot = { label: "已配置", tone: "success" } as const;

/** 服务商列表行属性，只有展开区拥有字段内边距，避免 Section 与 Group 重复包裹。 */
interface WebProviderRowProps {
  /** 服务商持久枚举，亦用于稳定行身份。 */ value: string;
  /** 用户可见的简短服务商名称。 */ label: string;
  /** 当前能力所有单选控件共用的名称，不与其他能力串组。 */ group_name: string;
  /** 当前草稿是否选用该服务商，不代表已保存。 */ selected: boolean;
  /** 保存和测试期间禁用选择与配置。 */ disabled?: boolean;
  /** 当前是否展示该服务商的参数。 */ expanded?: boolean;
  /** true 表示已有配置，false 表示缺少必填配置，省略时无需配置即可使用。 */ configured?: boolean;
  /** 提交期间仅显示保存进度，避免重复操作。 */ saving?: boolean;
  /** 必要的一行说明，仅按需出现。 */ description?: ReactNode;
  /** 配置入口文案；无参数的服务商不显示入口。 */ action?: string;
  /** 收起时的图标；展开时统一为收起图标。 */ icon?: PowerRendererButtonProps["icon"];
  /** 选择本服务商，只更新草稿。 */ on_select(): void;
  /** 独立展开或收起，不改变单选值。 */ on_toggle?(): void;
  /** 保存或取消折叠时恢复焦点的原生按钮。 */ action_ref?: Ref<HTMLButtonElement>;
  /** 展开区内容，不增加重复标题或背景。 */ children?: ReactNode;
  /** 统一设置行与行内排列组件。 */ components: PowerRendererUiComponents;
}

/** 名称与单选关联，配置按钮保持原生键盘及展开语义。 */
export function WebProviderRow(props: WebProviderRowProps) {
  const { Row, Radio, Button, Status } = props.components;
  const unavailable = props.configured === false;
  const status_label = unavailable ? "未配置" : props.configured ? configured_dot.label : undefined;
  const selection_disabled = unavailable || props.disabled;
  const identity = useId();
  const input_id = `${identity}-provider`;
  const panel_id = `${identity}-config`;
  return <div data-web-provider={props.value}>
    <Row leading={<Radio id={input_id} name={props.group_name} value={props.value} checked={props.selected && !unavailable}
        disabled={selection_disabled} on_select={() => { if (!selection_disabled) props.on_select(); }} />}
      label={<label htmlFor={input_id} title={unavailable ? "请先配置并保存" : undefined}
        style={unavailable ? { color: "var(--surface-muted-foreground)", opacity: 0.76, cursor: "default" } : undefined}>{props.label}</label>}
      description={props.description}
      trailing={props.saving ? <Status>保存中…</Status> : props.action ? <Button button_ref={props.action_ref} size="icon" disabled={props.disabled}
        icon={props.expanded ? "collapse" : props.icon} idle_status={props.configured ? configured_dot : ""}
        aria_label={[props.label, status_label, props.action].filter(Boolean).join("，")} title={`${props.action} ${props.label}`}
        aria_expanded={props.icon === "undo" ? undefined : props.expanded} aria_controls={props.expanded ? panel_id : undefined}
        on_click={props.on_toggle}>{props.action}</Button> : undefined} />
    {props.expanded ? <section id={panel_id} aria-label={`${props.label} 配置`} style={{ display: "flex", flexDirection: "column", gap: ".75rem", minWidth: 0, padding: "0 .875rem .875rem" }}>{props.children}</section> : null}
  </div>;
}
