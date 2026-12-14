/** Notification 主工作区：根据列表路由直接展示完整详情，统一管理离开保护和可见已读。 */
import { Inbox_directory } from "./InboxDirectory.js";
import { useEffect, useRef, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import type { InboxEntry } from "../types/Inbox.js";
import { InboxStore } from "./InboxStore.js";
import { use_inbox } from "./InboxContext.js";
import { inbox_entries } from "./InboxEntries.js";
import { InboxEntryDetail } from "./InboxDetail.js";
import { InboxIcon } from "./InboxIcon.js";

/** 列表与正文共享公开快照；只有当前 Mainview 表单持有用户输入。 */
export function NotificationMainview({ store, options, ...props }: PowerMainviewComponentProps & {
  /** 当前通知工作区共享的快照与未提交状态。 */ store: InboxStore;
  /** 宿主的表单、来源导航和离开保护适配。 */ options: NotificationRendererOptions;
}) {
  const { state } = use_inbox(store, props);
  const [filter, set_filter] = useState("all");
  const detail_region = useRef<HTMLDivElement>(null);
  const entry_key = props.navigation.route.entry_key;
  const entries = inbox_entries(state.data, "all");
  const selected = state.selected?.key === entry_key ? state.selected : entries.find((entry) => entry.key === entry_key);
  useEffect(() => {
    if (selected && store.get_snapshot().selected?.key !== selected.key) store.select(selected);
    else if (!entry_key && store.get_snapshot().selected) store.close();
  }, [selected, entry_key, store]);
  useEffect(() => options.register_leave_guard?.(() => store.can_leave(props.ui)), [options, store, props.ui]);
  useEffect(() => {
    const before_unload = (event: BeforeUnloadEvent) => {
      const current = store.get_snapshot();
      if (!current.dirty_key && !current.busy_key) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", before_unload);
    return () => window.removeEventListener("beforeunload", before_unload);
  }, [store]);
  useEffect(() => {
    if (!selected) return;
    detail_region.current?.focus({ preventScroll: true });
    detail_region.current?.querySelector("[data-inbox-content]")?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [selected?.key]);
  const choose = async (entry: InboxEntry) => {
    if (entry.key === entry_key) return;
    if (!options.register_leave_guard && !await store.can_leave(props.ui)) return;
    props.navigation.navigate({ entry_key: entry.key });
  };
  const { Page, EmptyState, LoadingState, Button } = props.ui.components;
  const next = inbox_entries(state.data, "pending").find((entry) => entry.key !== selected?.key);
  const unavailable = !!state.error || !!state.data?.unavailable_agents.includes(selected?.pending?.agent_id ?? "");
  const loading_failed = !state.data && !!state.error;
  if (!entry_key) return <Inbox_directory {...props} store={store} options={options} filter={filter} set_filter={set_filter} />;
  const back = async () => {
    if (options.register_leave_guard || await store.can_leave(props.ui)) props.navigation.navigate({});
  };
  return <>
    <div className="px-4 pt-3"><Button on_click={back}>返回收件箱</Button></div>
    <div ref={detail_region} tabIndex={-1} className="inbox-workspace" role="region" aria-label="收件箱主页面">
    {selected ? <InboxEntryDetail key={selected.key} entry={selected} current={entries.find((entry) => entry.key === selected.key)}
      handled={state.handled.has(selected.key)} store={store} options={options} props={props}
      unavailable={unavailable} next={next} choose={choose} can_read />
      : <Page layout="detail"><div className="inbox-workspace-placeholder" role="status">
        {state.loading ? <LoadingState label="正在读取收件箱…" /> : <EmptyState
          icon={<InboxIcon kind={loading_failed ? "failure" : entries.length ? "inbox" : "check"} />}
          title={loading_failed ? "暂时无法读取收件箱" : entries.length ? entry_key ? "事项已不可用" : "选择一个事项" : "收件箱已清空"}
          action={loading_failed ? <Button on_click={() => void store.refresh()}>重试</Button> : undefined}
        />}
      </div></Page>}
    </div>
  </>;
}
