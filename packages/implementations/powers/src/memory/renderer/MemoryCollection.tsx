/** Memory 集合复用 Settings 的分组行；记录与新建打开独立 tab，集合与滚动始终保留。 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MemoryListResult, MemoryRecord } from "../types/MemoryProtocol.js";
import type { MemoryRecordsViewProps } from "../types/MemoryRenderer.js";
import { memory_preview, memory_time, memory_title } from "./MemoryPresentation.js";

/** 独立渲染列表，记录正文由同级路由读取。 */
export function MemoryCollection(props: MemoryRecordsViewProps) {
  const { power, ui, scope, kind, agent_id, workspace_id, collection = {}, on_collection_change } = props;
  const { Button, Callout, EmptyState, Group, Inline, Input, ItemMenu, LoadingState, Select, Status, Toolbar } = ui.components;
  const [query, set_query] = useState("");
  const search_query = props.searchable === false ? "" : query.trim();
  const sort = collection.sort === "created_at" ? "created_at" : "updated_at";
  const offset = typeof collection.offset === "number" && Number.isSafeInteger(collection.offset) && collection.offset >= 0 ? collection.offset : 0;
  const [listing, set_listing] = useState<MemoryListResult>();
  const [selected, set_selected] = useState(props.selected_memory_id);
  const [error, set_error] = useState("");
  const [loading, set_loading] = useState(true);
  const [revision, set_revision] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const query_key = JSON.stringify([scope, kind, agent_id, workspace_id, sort, offset, search_query]);
  const [loaded_key, set_loaded_key] = useState("");
  const routing = { scope, ...(agent_id ? { agent_id } : {}), ...(workspace_id ? { workspace_id } : {}) };
  const noun = kind === "agreement" ? "约定" : "知识";
  useEffect(() => {
    let disposed = false;
    set_loading(true); set_error("");
    const request = search_query ? power.invoke<{ items: { memory: MemoryRecord }[] }>("memory.search", { routing, payload: { query: search_query, kind, max_results: 50 } })
      .then((result): MemoryListResult => {
        const records = [...new Map(result.items.map(({ memory }) => [memory.memory_id, memory])).values()]
          .sort((left, right) => right[sort].localeCompare(left[sort]) || left.memory_id.localeCompare(right.memory_id));
        return { items: records.map((item) => ({ ...item, label: memory_title(item) })), total: records.length, provider: "builtin", scope_counts: { user: 0, agent: 0, workspace: 0 } };
      }) : power.invoke<MemoryListResult>("memory.list", { routing, payload: { kind, sort, offset, limit: 30 } });
    void request
      .then((result) => {
        if (disposed) return;
        if (offset >= result.total && offset > 0) { on_collection_change?.({ offset: Math.max(0, Math.floor((result.total - 1) / 30) * 30) }); }
        set_listing(result); set_loaded_key(query_key);
      }).catch((reason) => { if (!disposed) set_error(String(reason)); }).finally(() => { if (!disposed) set_loading(false); });
    return () => { disposed = true; };
  }, [power, scope, kind, agent_id, workspace_id, sort, offset, search_query, revision, ui.revision]);
  useLayoutEffect(() => {
    if (loaded_key !== query_key) return;
    const scroll = region.current?.closest<HTMLElement>(".sidebar-body-scroll");
    if (scroll) scroll.scrollTop = props.scroll_positions?.get(query_key) ?? 0;
  }, [loaded_key, query_key]);
  const navigate = (record?: MemoryRecord) => {
    const scroll = region.current?.closest<HTMLElement>(".sidebar-body-scroll");
    if (scroll) props.scroll_positions?.set(query_key, scroll.scrollTop);
    if (record) set_selected(record.memory_id);
    const owner = scope === "user" ? "user" : agent_id ?? workspace_id ?? "";
    ui.open_view({ view_id: "memory_detail", resource_key: record ? JSON.stringify([scope, agent_id, workspace_id, record.memory_id]) : JSON.stringify(["create", scope, owner, kind]),
      title: record ? memory_title(record) : `新增${noun}`, input: { ...routing, kind, ...(record ? { memory_id: record.memory_id } : { create: true }) } });
  };
  return <div ref={region} style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
    <Toolbar title={<Inline><span>{props.title ?? (scope === "workspace" ? "项目知识" : scope === "agent" ? `Agent ${noun}` : kind === "agreement" ? "用户约定" : "用户知识")}</span>
      {loaded_key === query_key && listing ? <Status>{listing.total}</Status> : null}</Inline>}
      actions={<Inline>
        {props.toolbar}
        <label style={{ display: "inline-flex", alignItems: "center", gap: ".5rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>排序<Select value={sort} options={[{ value: "updated_at", label: "最近更新" }, { value: "created_at", label: "最近创建" }]}
          on_value_change={(value) => on_collection_change?.({ sort: value, offset: 0 })} /></label>
        <Button on_click={() => navigate()}>新增{noun}</Button>
        <ItemMenu label="记忆列表操作" actions={[{ action_id: "refresh", label: "刷新", disabled: loading, on_select: () => set_revision((value) => value + 1) }]} />
      </Inline>} />
    {props.searchable !== false ? <label style={{ fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>搜索{noun}<Input value={query} placeholder={`搜索${noun}…`} on_value_change={(value) => { set_query(value); on_collection_change?.({ offset: 0 }); }} /></label> : null}
    {error ? <Callout tone="danger">{error}</Callout> : null}
    {loading || loaded_key !== query_key ? error ? null : <LoadingState label="正在读取记忆…" />
      : !listing?.items.length ? <EmptyState title={`还没有${noun}`} size="compact" />
      : <Group>{listing.items.map((item) => <MemoryPreviewRow key={item.memory_id} record={item}
        selected={selected === item.memory_id} on_select={() => navigate(item)} ui={ui} />)}</Group>}
    {!search_query && listing && listing.total > 30 ? <Inline>
      <Button disabled={loading || offset === 0} on_click={() => on_collection_change?.({ offset: Math.max(0, offset - 30) })}>上一页</Button>
      <Status>{listing.total ? offset + 1 : 0}–{offset + listing.items.length} / {listing.total}</Status>
      <Button disabled={loading || offset + 30 >= listing.total} on_click={() => on_collection_change?.({ offset: offset + 30 })}>下一页</Button>
    </Inline> : null}
  </div>;
}

/** 与 Agent Skills 共用 Group + Row，约定只预览正文，知识保留标题与一行摘要。 */
function MemoryPreviewRow({ record, selected, on_select, ui }: {
  /** 当前授权范围内的完整列表记录。 */ record: MemoryRecord;
  /** 当前集合最后打开的记录，行底保持位置标记。 */ selected?: boolean;
  /** 在独立 tab 中打开原记录，不进行写入。 */ on_select(): void;
  /** 共享设置行组件。 */ ui: MemoryRecordsViewProps["ui"];
}) {
  const { Row } = ui.components;
  const content = memory_preview(record.content);
  const updated = new Date(record.updated_at);
  const short_time = Number.isFinite(updated.getTime()) ? updated.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : record.updated_at;
  return <div data-memory-row="" aria-current={selected ? "true" : undefined} style={{ minWidth: 0, background: selected ? "var(--interaction-selected)" : undefined }}>
    <Row on_click={on_select}
      label={record.kind === "knowledge" ? <span title={record.title} style={{ display: "block", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{record.title}</span>
        : <span title={content} style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden", overflowWrap: "anywhere", lineHeight: 1.6 }}>{content}</span>}
      description={record.kind === "knowledge" && content && content !== record.title ? <span title={content} style={{ display: "block", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{content}</span> : undefined}
      trailing={<time title={memory_time(record.updated_at)} style={{ flexShrink: 0, fontSize: "var(--text-2xs, .6875rem)", color: "var(--muted-foreground)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{short_time}</time>} />
  </div>;
}
