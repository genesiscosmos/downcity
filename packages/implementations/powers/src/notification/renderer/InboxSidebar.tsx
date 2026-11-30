/** Inbox 业务侧栏：统一的两行事项列表，分类仅通过顶部筛选，保留整理操作与读取重试。 */
import { useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import type { InboxEntry } from "../types/Inbox.js";
import { InboxStore } from "./InboxStore.js";
import { use_inbox } from "./InboxContext.js";
import { inbox_entries } from "./InboxEntries.js";
import { InboxList } from "./InboxList.js";
import { InboxIcon } from "./InboxIcon.js";

/** 列表只更新事项路由，表单由 Mainview 挂载；切换前检查未提交状态。 */
export function Inbox_sidebar({ store, options, ...props }: PowerMainviewComponentProps & {
  /** Renderer 工厂拥有的临时共享状态。 */ store: InboxStore;
  /** 与详情共用的宿主头像和关注状态适配。 */ options: NotificationRendererOptions;
}) {
  const { state } = use_inbox(store, props);
  const [filter, set_filter] = useState("all");
  const choose = async (entry: InboxEntry) => {
    if (props.navigation.route.entry_key === entry.key) return;
    if (!options.register_leave_guard && !await store.can_leave(props.ui)) return;
    props.navigation.navigate({ entry_key: entry.key });
  };
  const { Sidebar, Tabs, ListSection, ListHint, ItemMenu, EmptyState, LoadingState, Button } = props.ui.components;
  const data = state.data;
  const entries = inbox_entries(data, "all").filter((entry) => {
    // 中断请求仍可查看；失败通知阅读后自然归入“通知”筛选。
    const needs_attention = !!entry.pending || (entry.unread && entry.update?.outcome === "failure");
    return filter === "all" || (filter === "pending" ? needs_attention : !needs_attention);
  });
  const update_notifications = async (operation: "read" | "clear" | "clear_read", entry?: InboxEntry) => {
    await store.update_notifications(operation, entry);
    props.ui.invalidate();
  };
  const busy = !!state.update_action;
  return <Sidebar
    filters={<Tabs variant="segmented" value={filter} label="事项分类" items={[{ value: "all", label: "全部" }, { value: "pending", label: "需要处理" }, { value: "updates", label: "通知" }]} on_value_change={set_filter} />}
    actions={
    <ItemMenu label="收件箱操作" actions={[
      { action_id: "read_all_updates", label: "全部通知标为已读", disabled: busy || !data?.unread_update_count, on_select: () => update_notifications("read") },
      { action_id: "clear_read_updates", label: "清除已读通知", disabled: busy || !data?.items.some((item) => item.scope === "inbox" && item.read), on_select: () => update_notifications("clear_read") },
    ]} />
  }>
    <div className="inbox-resource-items" role="region" aria-label="收件箱事项">
      {state.error && data ? <ListHint><span className="inbox-refresh-notice" role="status">内容暂未更新<Button on_click={() => void store.refresh()}>重试</Button></span></ListHint> : null}
      {state.update_error ? <ListHint><span className="inbox-inline-error" role="alert" title={state.update_error}>通知整理失败，请重试。</span></ListHint> : null}
      {state.loading || !data || !entries.length ? <div className="inbox-resource-placeholder" role="status">
        {state.loading ? <LoadingState label="正在读取收件箱…" />
          : !data ? <EmptyState size="compact" title="暂时无法读取" action={<Button on_click={() => void store.refresh()}>重试</Button>} icon={<span className="inbox-empty-icon"><InboxIcon kind="failure" /></span>} />
            : <EmptyState size="compact" title="暂无事项" icon={<span className="inbox-empty-icon"><InboxIcon kind="inbox" /></span>} />}
      </div> : <ListSection spacing="comfortable">
        <InboxList entries={entries} selected_key={typeof props.navigation.route.entry_key === "string" ? props.navigation.route.entry_key : undefined} busy={busy} choose={choose} update_notifications={update_notifications} props={props} options={options} />
      </ListSection>}
    </div>
  </Sidebar>;
}
