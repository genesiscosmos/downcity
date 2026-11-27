/** Notification 主内容只展示事项概况；交互表单在具备关闭 guard 的独立详情标签中挂载。 */
import { useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import { InboxStore } from "./InboxStore.js";
import { use_inbox } from "./InboxContext.js";
import { inbox_entries } from "./InboxEntries.js";

/** Sidebar 与详情共享后端快照，选择本身不提交表单、不提前标记已读。 */
export function NotificationMainview(props: PowerMainviewComponentProps) {
  const [store] = useState(() => new InboxStore());
  const { state } = use_inbox(store, props);
  const { Page, Toolbar, Row, Group, EmptyState, LoadingState, Button, Callout } = props.ui.components;
  const entries = inbox_entries(state.data, "all");
  const selected = entries.find((entry) => entry.key === props.navigation.route.entry_key);
  return <Page>
    {state.error ? <Callout tone="danger">{state.error}</Callout> : null}
    {state.loading && !state.data ? <LoadingState label="正在读取收件箱…" /> : selected ? <>
      <Toolbar title={selected.title} actions={<Button on_click={() => props.ui.open_view({ view_id: "inbox_detail", resource_key: selected.key, title: selected.title, input: { entry_key: selected.key } })}>打开详情</Button>} />
      <Group><Row label={selected.source} description={selected.summary || undefined} /></Group>
    </> : <EmptyState title={entries.length ? "选择一个事项" : "收件箱已清空"} />}
  </Page>;
}
