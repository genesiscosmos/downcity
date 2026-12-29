/** Inbox 事项列表：统一的两行事项列表，分类仅通过顶部筛选，保留整理操作与读取重试。 */
import type { BlockMainviewComponentProps } from "@downcity/city/block/react";
import { useState } from "react";
import type { NotificationListResult, NotificationRendererOptions } from "../types/NotificationRenderer.js";
import type { InboxEntry } from "../types/Inbox.js";
import { InboxStore } from "./InboxStore.js";
import { inbox_entries } from "./InboxEntries.js";
import { InboxList } from "./InboxList.js";
import { InboxIcon } from "./InboxIcon.js";

/** 首页只展示集合，切换或关闭详情标签不改变当前筛选。 */
export function Inbox_directory({ store, options, filter, set_filter, ...props }: BlockMainviewComponentProps & {
  /** 当前分类。 */ filter: string;
  /** 切换分类。 */ set_filter: (value: string) => void;
  /** Renderer 工厂拥有的临时共享状态。 */ store: InboxStore;
  /** 与详情共用的宿主头像和关注状态适配。 */ options: NotificationRendererOptions;
}) {
  const state = store.get_snapshot();
  const { List, Page, ItemMenu, Tabs, ListSection, ListHint, EmptyState, LoadingState, Button } = props.ui.components;
  const data = state.data;
  const confirmations = store.can_go_back || filter === "updates" ? [] : data?.confirmations ?? [];
  const entries = inbox_entries(data, "all").filter((entry) => {
    if (store.can_go_back && entry.pending) return false;
    // 中断请求仍可查看；失败通知阅读后自然归入“通知”筛选。
    const needs_attention = !!entry.pending || (entry.unread && entry.update?.outcome === "failure");
    return filter === "all" || (filter === "pending" ? needs_attention : !needs_attention);
  });
  const update_notifications = async (operation: "read" | "clear" | "clear_read", entry?: InboxEntry) => {
    await store.update_notifications(operation, entry);
    props.ui.invalidate();
  };
  const busy = !!state.update_action;
  return <Page><List
    toolbar={<Tabs variant="segmented" value={filter} label="事项分类" items={[{ value: "all", label: "全部" }, { value: "pending", label: "需要处理" }, { value: "updates", label: "通知" }]} on_value_change={set_filter} />}
    actions={<ItemMenu label="整理通知" actions={[
      { action_id: "read_all_updates", label: "全部通知标为已读", disabled: busy || !data?.unread_update_count, on_select: () => update_notifications("read") },
      { action_id: "clear_read_updates", label: "清除已读通知", disabled: busy || !store.current_page?.read_count, on_select: () => update_notifications("clear_read") },
    ]} />}>
    <div className="inbox-resource-items" role="region" aria-label="收件箱事项">
      {state.error && data ? <ListHint><span className="inbox-refresh-notice" role="status">内容暂未更新<Button on_click={() => void store.refresh()}>重试</Button></span></ListHint> : null}
      {state.update_error ? <ListHint><span className="inbox-inline-error" role="alert" title={state.update_error}>通知整理失败，请重试。</span></ListHint> : null}
      {state.loading || !data || (!entries.length && !confirmations.length) ? <div className="inbox-resource-placeholder" role="status">
        {state.loading ? <LoadingState label="正在读取收件箱…" />
          : !data ? <EmptyState size="compact" title="暂时无法读取" action={<Button on_click={() => void store.refresh()}>重试</Button>} icon={<span className="inbox-empty-icon"><InboxIcon kind="failure" /></span>} />
            : <EmptyState size="compact" title="暂无事项" icon={<span className="inbox-empty-icon"><InboxIcon kind="inbox" /></span>} />}
      </div> : <ListSection spacing="comfortable">
        {confirmations.map(item => <InboxConfirmation key={item.interaction_id} item={item} props={props} options={options} />)}
        <InboxList entries={entries} busy={busy} update_notifications={update_notifications} props={props} options={options} />
      </ListSection>}
      {store.can_go_back || store.current_page?.next ? <ListHint>
        {store.can_go_back ? <Button on_click={() => store.navigate("previous")}>上一页</Button> : null}
        {store.current_page?.next ? <Button on_click={() => store.navigate("next")}>下一页</Button> : null}
      </ListHint> : null}
    </div>
  </List></Page>;
}

/** 独立确认只发送决定，终态和角标都等待 City 的快照。 */
function InboxConfirmation({ item, props, options }: {
  /** 宿主提供私密输入，不将答案提交给通用操作网关。 */
  options: NotificationRendererOptions;
  /** 不携带原始执行参数的公开请求。 */
  item: NotificationListResult["confirmations"][number];
  /** 当前页面的操作网关与 UI。 */
  props: BlockMainviewComponentProps;
}) {
  const { Button } = props.ui.components;
  const [busy, set_busy] = useState(false);
  const [failed, set_failed] = useState(false);
  const decide = async (outcome: "resolved" | "denied") => {
    if (busy) return;
    set_busy(true);
    set_failed(false);
    try {
      await props.block.invoke("interaction.decide_confirmation", { interaction_id: item.interaction_id, outcome });
      props.ui.invalidate();
    } catch {
      set_failed(true);
      set_busy(false);
    }
  };
  return <article className="inbox-confirmation" aria-busy={busy}>
    <div className="inbox-confirmation-body">
      <small>Block · <bdi>{item.block_id}</bdi></small>
      <div dir="auto">{item.title}</div>
      {item.question ? options.render_private_field?.(item.interaction_id, item.question, busy, () => props.ui.invalidate()) ?? <div>当前客户端不支持私密输入</div> : null}
      {failed ? <div role="alert" className="inbox-inline-error">提交未确认，请核对请求状态。</div> : null}
    </div>
    <Button disabled={busy} on_click={() => decide("denied")}>拒绝</Button>
    {!item.question ? <Button disabled={busy} on_click={() => decide("resolved")}>允许</Button> : null}
  </article>;
}
