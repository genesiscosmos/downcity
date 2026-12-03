/**
 * Web 分类设置的折叠凭据项：列表只显示状态和入口，密码在展开详情内编辑。
 * 新增、替换、移除均留在草稿中，分类保存回执明确推进状态；已保存秘密永不回显。
 */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { WebProviderRow } from "./WebProviderRow.js";
import type { PowerRendererUiComponents } from "@downcity/city/power/react";
import type { WebCredentialTarget } from "@/web/types/WebPowerConfig.js";

/** 密钥输入行属性。 */
export interface WebSecretRowProps {
  /** 字段的用户可见名称。 */
  readonly label: string;
  /** 服务商稳定枚举，与当前分类的单选值对应。 */
  readonly provider_value: string;
  /** 当前挂载分类的单选组名称。 */
  readonly group_name: string;
  /** 当前草稿是否使用该服务商。 */
  readonly selected: boolean;
  /** 仅选择当前服务商，不展开配置。 */
  select(): void;
  /** 服务端记录的「已配置」状态。 */
  readonly configured: boolean;
  /** 本次准备写入的新值。 */
  readonly value: string;
  /** 保存或测试期间暂停编辑与清除操作。 */
  readonly disabled?: boolean;
  /** 当前分类正在提交该凭据，区别于仅测试或保存其他字段。 */
  readonly saving?: boolean;
  /** 该凭据成功提交的递增序号；仅明确保存回执触发折叠。 */
  readonly commit_revision: number;
  /** 取消该凭据的本轮新增、替换或移除，其他字段保持原草稿。 */
  cancel(): void;
  /** 用户是否已要求清除该密钥。 */
  readonly cleared: boolean;
  /** 更新新值。 */
  set_value(value: string): void;
  /** 标记为清除。 */
  clear(): void;
  /** 撤销清除。 */
  restore(): void;
  /** 该密钥对应的凭据项，用于跳转到服务商控制台。 */
  readonly target: WebCredentialTarget;
  /** 打开服务商控制台。 */
  readonly on_open_console: (target: WebCredentialTarget) => void;
  /** 宿主 UI 组件。 */
  readonly components: PowerRendererUiComponents;
}

/** 折叠保留输入，取消才清除此项草稿；成功保存折叠，失败维持编辑位置和状态。 */
export function WebSecretRow(props: WebSecretRowProps): ReactNode {
  const { Input, ItemMenu, Link } = props.components;
  const [expanded, set_expanded] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const committed = useRef(props.commit_revision);
  const pending = !!props.value || props.cleared;
  const status = props.saving ? "保存中…" : props.cleared ? "待移除" : props.value ? props.configured ? "待修改" : "待添加" : props.configured ? "已配置" : "未添加";
  const action = props.saving ? "" : props.cleared ? "撤销" : expanded ? "收起" : pending ? "继续编辑" : props.configured ? "修改" : "添加";
  const collapse = () => {
    const details = container.current;
    if (details?.contains(document.activeElement)) trigger.current?.focus();
    set_expanded(false);
  };
  useLayoutEffect(() => {
    if (committed.current === props.commit_revision) return;
    committed.current = props.commit_revision;
    collapse();
  }, [props.commit_revision]);
  return <div ref={container} data-web-credential={props.target}>
    <WebProviderRow value={props.provider_value} label={props.label} group_name={props.group_name} selected={props.selected} disabled={props.disabled}
      status={status} action={action || undefined} expanded={expanded} action_ref={trigger} components={props.components} on_select={props.select}
      on_toggle={() => {
        if (props.disabled) return;
        if (props.cleared) { props.restore(); return; }
        set_expanded((value) => !value);
      }}>
      <label style={{ display: "flex", flexDirection: "column", gap: ".5rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{props.configured ? "新 API Key" : "添加 API Key"}
        <Input fill type="password" value={props.value} disabled={props.disabled} on_value_change={props.set_value} placeholder={props.configured ? "留空保留原值" : "输入 API Key"} />
      </label>
      {props.target === "deepseek_api_key" || props.target === "context_dev_api_key" ? <span style={{ fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>搜索与网页读取共用。</span> : null}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".75rem" }}>
        <Link external on_click={() => props.on_open_console(props.target)}>获取 Key</Link>
        <button type="button" disabled={props.disabled} onClick={() => { props.cancel(); collapse(); }}
          style={{ border: 0, background: "none", padding: ".25rem 0", font: "inherit", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)", cursor: props.disabled ? "default" : "pointer" }}>取消</button>
        {props.configured ? <ItemMenu label={`${props.label} 凭据操作`} actions={[{
          action_id: "remove", label: "移除 API Key", disabled: props.disabled, destructive: true,
          on_select: () => { props.clear(); collapse(); },
        }]} /> : null}
      </div>
    </WebProviderRow>
  </div>;
}
