/** Inbox 首页和详情标签共享公开快照，以及同一套事项打开规则。 */
import { useEffect, useSyncExternalStore } from "react";
import type { BlockMainviewComponentProps, BlockRendererUi } from "@downcity/city/block/react";
import type { InboxEntry } from "../types/Inbox.js";
import type { InboxStore } from "./InboxStore.js";

/** 初始读取和宿主刷新使用同一 Store，卸载时释放当前插槽的网关。 */
export function use_inbox(store: InboxStore, props: Pick<BlockMainviewComponentProps, "block" | "ui">) {
  const state = useSyncExternalStore(store.subscribe, store.get_snapshot, store.get_snapshot);
  const { block, ui } = props;
  useEffect(() => store.attach(block), [store, block]);
  useEffect(() => store.invalidate(ui.revision), [store, block, ui.revision]);
  return { state };
}

/** 列表、行菜单与下一项使用同一资源键；宿主只收到公开标题和稳定引用。 */
export function open_inbox_entry(ui: Pick<BlockRendererUi, "open_view">, entry: InboxEntry): void {
  ui.open_view({ view_id: "inbox_entry", resource_key: entry.key, title: entry.title, input: { entry_key: entry.key } });
}
