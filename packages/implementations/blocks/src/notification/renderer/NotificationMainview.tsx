/** 收件箱首页和独立事项标签：首页保留筛选和游标，详情按稳定键读取。 */
import { Inbox_directory } from "./InboxDirectory.js";
import { useEffect, useMemo, useState } from "react";
import type { BlockMainviewComponentProps, BlockViewComponentProps } from "@downcity/city/block/react";
import type { NotificationRendererOptions } from "../types/NotificationRenderer.js";
import type { InboxEntry } from "../types/Inbox.js";
import { InboxStore } from "./InboxStore.js";
import { use_inbox } from "./InboxContext.js";
import { inbox_entries } from "./InboxEntries.js";
import { InboxEntryDetail } from "./InboxDetail.js";
import { InboxIcon } from "./InboxIcon.js";

/** 当前宿主内所有收件箱页面共用的依赖。 */
interface InboxProps {
  /** 当前通知工作区共享的公开快照。 */ store: InboxStore;
  /** 宿主的表单、来源导航和身份展示。 */ options: NotificationRendererOptions;
}

/** 首页只提供集合。 */
export function NotificationMainview(props: BlockMainviewComponentProps & InboxProps) {
  use_inbox(props.store, props);
  const filter = props.store.current_filter;
  const set_filter = (value: string) => props.store.navigate("filter", value);
  return <Inbox_directory {...props} filter={filter} set_filter={set_filter} />;
}

/** 当前标签只跟踪输入指定的事项，待处理请求消失后仍能在原位说明结果。 */
export function InboxEntryView({ store: _directory, options, ...props }: BlockViewComponentProps & InboxProps) {
  const entry_key = String(props.input.entry_key);
  const store = useMemo(() => new InboxStore(undefined, entry_key), [entry_key]);
  const { state } = use_inbox(store, props);
  const [previous, set_previous] = useState<InboxEntry>();
  const current = useMemo(() => inbox_entries(state.data, "all").find((entry) => entry.key === entry_key), [state.data, entry_key]);
  useEffect(() => {
    if (current?.pending) set_previous(current);
  }, [current]);
  const selected = current ?? (previous?.key === entry_key ? previous : undefined);
  const next = useMemo(() => inbox_entries(state.data, "pending").find((entry) => entry.key !== entry_key), [state.data, entry_key]);
  const unavailable = !!state.error || !!state.data?.unavailable_agents.includes(selected?.pending?.agent_id ?? "");
  const loading_failed = !state.data && !!state.error;
  const { Page, EmptyState, LoadingState, Button } = props.ui.components;
  return <div className="inbox-workspace" role="region" aria-label="收件箱事项详情">
    {selected ? <InboxEntryDetail key={selected.key} entry={selected} current={current}
      store={store} options={options} props={props} unavailable={unavailable} next={next} />
      : <Page layout="detail"><div className="inbox-workspace-placeholder" role="status">
        {state.loading ? <LoadingState label="正在读取收件箱…" /> : <EmptyState
          icon={<InboxIcon kind={loading_failed ? "failure" : "inbox"} />}
          title={loading_failed ? "暂时无法读取收件箱" : "事项已不可用"}
          action={loading_failed ? <Button on_click={() => void store.refresh()}>重试</Button> : undefined}
        />}
      </div></Page>}
  </div>;
}
