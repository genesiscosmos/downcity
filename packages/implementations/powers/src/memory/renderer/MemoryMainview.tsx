/** Memory 主工作区只展示分类集合；详情与新建通过宿主独立资源 tab 打开，列表原位保留。 */
import { useEffect, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { PowerJsonObject } from "@downcity/city/power";
import type { MemoryManagementScopes } from "../types/MemoryManagement.js";
import { memory_categories, memory_category, memory_list_route, memory_collection_route, update_memory_collection } from "./MemoryNavigation.js";
import { MemoryCollection, create_memory, memory_sort_options } from "./MemoryCollection.js";
import { memory_config_view as MemoryConfigView } from "./MemoryConfigView.js";
import { MemoryJobs } from "./MemoryJobs.js";

/** 项目范围、记忆分类和资源阅读始终使用同一宿主导航。 */
export function MemoryMainview(props: PowerMainviewComponentProps & {
  /** Renderer 实例拥有的集合滚动缓存，不包含记忆正文。 */ scroll_positions: Map<string, number>;
}) {
  const { power, navigation, scroll_positions } = props;
  const { Page, Tabs, Inline, Button, ItemMenu, EmptyState, Callout, Select, LoadingState } = props.ui.components;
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
  const on_collection_change = (patch: PowerJsonObject) => navigation.navigate(update_memory_collection(route, patch));
  const scope = category === "workspace" ? "workspace" : "user";
  const kind = category === "agreement" ? "agreement" : "knowledge";
  const has_project = !!workspace_id && scopes?.workspaces.some(item => item.workspace_id === workspace_id);
  const show_records = category === "agreement" || category === "knowledge" || (category === "workspace" && has_project);
  const sort = memory_sort_options.find(item => item.value === collection.sort) ?? memory_sort_options[0];
  const selected_id = typeof collection.selected_id === "string" ? collection.selected_id : undefined;
  const subject = JSON.stringify([category, workspace_id]);
  const [count, set_count] = useState<{
    /** 数据所属分类和项目，避免切换时短暂显示其他集合的数量。 */ subject: string;
    /** 当前集合的完整条数，独立于分页大小。 */ total: number;
  }>();
  const on_total = (total: number) => set_count({ subject, total });
  const total = count?.subject === subject && (show_records || category === "jobs") ? count.total : undefined;
  const options = memory_categories.map(item => item.value === category ? { ...item, count: total } : item);
  return <Page>
    <Inline fill>
      <div className="flex min-w-0">
        <Tabs variant="segmented" label="记忆分类" value={category} items={options}
          on_value_change={view => navigation.navigate(memory_list_route(route, memory_category({ view })))} />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {show_records && <>
          <ItemMenu icon="sort" label={`排序：${sort.label}`} selected_action_id={sort.value}
            actions={memory_sort_options.map(item => ({ action_id: item.value, label: item.label,
              on_select: () => on_collection_change({ sort: item.value, offset: 0 }) }))} />
          <Button icon="add" size="icon" aria_label={kind === "agreement" ? "新增约定" : "新增知识"}
            on_click={() => create_memory({ ui, power, scope, kind, workspace_id: scope === "workspace" ? workspace_id : undefined })}>新增</Button>
        </>}
        <ItemMenu label="记忆操作" actions={[{ action_id: "refresh", label: "刷新", on_select: ui.invalidate }]} />
      </div>
    </Inline>
    {category === "workspace" && <Inline>
      <Select value={workspace_id} options={[{ value: "", label: "选择项目" }, ...(scopes?.workspaces ?? []).map(item => ({ value: item.workspace_id, label: item.name }))]}
        on_value_change={value => on_collection_change({ workspace_id: value, offset: 0, selected_id: "" })} />
      {scope_error && <Callout tone="danger">{scope_error}</Callout>}
    </Inline>}
    {category === "config" ? <MemoryConfigView {...props} />
      : category === "jobs" ? <MemoryJobs {...props} on_total={on_total} />
      : show_records ? <MemoryCollection key={subject} power={power} ui={ui} scope={scope} kind={kind}
        workspace_id={scope === "workspace" ? workspace_id : undefined} searchable={false} collection={collection} on_collection_change={on_collection_change}
        scroll_positions={scroll_positions} selected_memory_id={selected_id} on_total={on_total} />
      : scope_error ? null : !scopes ? <LoadingState label="正在读取项目…" />
      : <EmptyState title={workspace_id ? "项目不可用，请重新选择" : "选择项目查看共享知识"} />}
  </Page>;
}
