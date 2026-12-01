/** Memory 主工作区只展示分类集合；详情与新建通过宿主独立资源 tab 打开，列表原位保留。 */
import { useEffect, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerJsonObject } from "@downcity/city/power";
import type { MemoryManagementScopes } from "../types/MemoryManagement.js";
import { memory_categories, memory_category, memory_collection_route, update_memory_collection } from "./MemoryNavigation.js";
import { Memory_records_view } from "./MemoryRecordsView.js";
import { memory_config_view as MemoryConfigView } from "./MemoryConfigView.js";
import { MemoryJobs } from "./MemoryJobs.js";

/** 项目范围、记忆分类和资源阅读始终使用同一宿主导航。 */
export function MemoryMainview(props: PowerMainviewComponentProps & {
  /** Renderer 实例拥有的集合滚动缓存，不包含记忆正文。 */ scroll_positions: Map<string, number>;
}) {
  const { power, navigation, scroll_positions } = props;
  const { Page, EmptyState, Callout, Select, Toolbar, LoadingState } = props.ui.components;
  const route = navigation.route;
  const category = memory_category(route);
  const collection = memory_collection_route(route);
  const workspace_id = typeof collection.workspace_id === "string" ? collection.workspace_id : "";
  const [scopes, set_scopes] = useState<MemoryManagementScopes>();
  const [scope_error, set_scope_error] = useState("");
  useEffect(() => {
    if (category !== "workspace") return;
    let disposed = false; set_scope_error("");
    void power.invoke<MemoryManagementScopes>("memory.scopes", {}).then((next) => { if (!disposed) set_scopes(next); })
      .catch((reason) => { if (!disposed) set_scope_error(String(reason)); });
    return () => { disposed = true; };
  }, [power, category, props.ui.revision]);
  const ui = props.ui;
  const content_style = { width: "100%", maxWidth: "48rem", minWidth: 0, marginInline: "auto", padding: "2.5rem 2rem 3rem", boxSizing: "border-box" as const };
  if (category === "config") return <Page layout="detail"><div style={content_style}><MemoryConfigView {...props} /></div></Page>;
  if (category === "jobs") return <Page layout="detail"><div style={content_style}><MemoryJobs {...props} /></div></Page>;
  const on_collection_change = (patch: PowerJsonObject) => navigation.navigate(update_memory_collection(route, patch));
  const scope = category === "workspace" ? "workspace" : "user";
  const kind = category === "agreement" ? "agreement" : "knowledge";
  const selected_id = typeof collection.selected_id === "string" ? collection.selected_id : undefined;
  const workspace_selector = <label style={{ display: "inline-flex", alignItems: "center", gap: ".5rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>项目<Select value={workspace_id}
    options={[{ value: "", label: "选择项目" }, ...(scopes?.workspaces ?? []).map((item) => ({ value: item.workspace_id, label: item.name }))]}
    on_value_change={(value) => on_collection_change({ workspace_id: value, offset: 0, selected_id: "" })} /></label>;
  if (scope === "workspace" && (!workspace_id || !scopes?.workspaces.some((item) => item.workspace_id === workspace_id))) return <Page layout="detail"><div style={content_style}>
    <Toolbar title="项目知识" actions={workspace_selector} />
    {scope_error ? <Callout tone="danger">{scope_error}</Callout> : !scopes ? <LoadingState label="正在读取项目…" />
      : <EmptyState title={workspace_id ? "项目不可用，请重新选择" : "选择项目查看共享知识"} />}
  </div></Page>;
  return <div data-memory-collection-scroll="" style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}>
    <Page layout="detail"><div style={content_style}>
      {scope_error ? <Callout tone="danger">{scope_error}</Callout> : null}
      <Memory_records_view key={JSON.stringify([category, workspace_id])} power={power} ui={ui} scope={scope} kind={kind}
        workspace_id={scope === "workspace" ? workspace_id : undefined} searchable={false} collection={collection} on_collection_change={on_collection_change}
        title={memory_categories.find((item) => item.value === category)?.label} toolbar={scope === "workspace" ? workspace_selector : undefined}
        scroll_positions={scroll_positions} selected_memory_id={selected_id} />
    </div></Page>
  </div>;
}
