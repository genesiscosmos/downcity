/** Inbox Sidebar 与 Mainview 共用的快照订阅和刷新生命周期。 */
import { useEffect, useSyncExternalStore } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import { InboxStore } from "./InboxStore.js";

/** 初始读取和宿主刷新使用同一 Store，卸载时释放当前插槽的网关。 */
export function use_inbox(store: InboxStore, props: Pick<PowerMainviewComponentProps, "power" | "ui">) {
  const state = useSyncExternalStore(store.subscribe, store.get_snapshot, store.get_snapshot);
  const { power, ui } = props;
  useEffect(() => store.attach(power), [store, power]);
  useEffect(() => { void store.refresh(); }, [store, ui.revision]);
  return { state };
}
