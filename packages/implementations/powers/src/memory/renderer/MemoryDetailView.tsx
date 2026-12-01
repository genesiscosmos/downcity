/** 逻辑对象资源 tab，按真实 scope 与 ID 打开统一详情。 */
import type { PowerViewComponentProps } from "@downcity/city/power/react";
import { Memory_records_view } from "./MemoryRecordsView.js";
/** 新建资源提交后可切换为已提交记录的稳定 tab 身份。 */
export interface MemoryDetailViewProps extends PowerViewComponentProps {
  /** 已保存记录的稳定身份；宿主可打开其详情并释放创建草稿 tab。 */
  on_created?(memory_id: string): void;
  /** 用户明确取消创建后关闭当前草稿 tab。 */
  on_cancel_create?(): void;
}

/** 各资源 tab 仅捕获自己的身份；页面切换不重建编辑中的记录。 */
export function memory_detail_view({ input, power, ui, on_created, on_cancel_create }: MemoryDetailViewProps) {
  const scope = input.scope === "user" || input.scope === "workspace" ? input.scope : "agent";
  const { Page } = ui.components;
  return <Page><Memory_records_view key={JSON.stringify(input)} power={power} ui={ui} scope={scope}
    kind={input.kind === "agreement" ? "agreement" : "knowledge"}
    agent_id={typeof input.agent_id === "string" ? input.agent_id : undefined}
    workspace_id={typeof input.workspace_id === "string" ? input.workspace_id : undefined}
    on_created={on_created} on_cancel_create={on_cancel_create} initial_create={input.create === true}
    initial_memory_id={typeof input.memory_id === "string" ? input.memory_id : undefined} /></Page>;
}
