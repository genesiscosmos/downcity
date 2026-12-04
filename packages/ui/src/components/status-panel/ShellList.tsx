"use client";
/** 活动 Shell 列表：命令截断并保留全文提示；宿主可提供只读输出导航，列表不控制进程。 */
import { TbLoader2 } from "react-icons/tb";
import { ControlMessagesProvider, use_control_translation as use_translation } from "../../lib/control-messages";
import type { ShellListProps } from "../../types/status-panel";
import { StatusPanelHeader } from "./StatusPanelHeader";

/** 进程事实由宿主更新；列表不解析工具消息，也不执行命令。 */
function ShellListContent({ items, on_select, hide_header_title }: ShellListProps) {
  const translate = use_translation("chat");
  return <div className="status-panel-list-area flex flex-col gap-0.5">
    <StatusPanelHeader title={translate("status_panel.shells")} hide_title={hide_header_title} />
    <div className="status-panel-list">
      {items.map(item => {
        const content = <>
        <TbLoader2 aria-hidden="true" className="status-panel-running-icon size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
        <div className="min-w-0 flex-1">
          <div title={item.cmd} className="truncate font-mono">{item.cmd}</div>
          <div title={item.session_label} className="status-panel-meta truncate text-2xs">{item.session_label}</div>
        </div>
        <span className="status-panel-shell-state shrink-0 text-2xs">{translate(`status_panel.shell_${item.status}`)}</span>
        </>;
        return on_select
          ? <button key={item.key} type="button" className="status-panel-item cursor-pointer" onClick={() => on_select(item.key)}>{content}</button>
          : <div key={item.key} className="status-panel-item">{content}</div>;
      })}
    </div>
  </div>;
}

/** 独用时接收宿主文案，组合时继承面板文案。 */
export function ShellList(props: ShellListProps) {
  return <ControlMessagesProvider translate={props.translate}><ShellListContent {...props} /></ControlMessagesProvider>;
}
