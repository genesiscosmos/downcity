/** Memory 单条记录：一条操作栏与互斥的阅读、编辑、来源或历史视图；写入保留版本检查。 */
import { useEffect, useRef, useState } from "react";
import type { MemoryRecord, MemoryReadResult, MemoryWriteResult } from "../types/MemoryProtocol.js";
import type { MemoryRecordsViewProps } from "../types/MemoryRenderer.js";
import { memory_scope_label, memory_time } from "./MemoryPresentation.js";
import { MemoryRecordSources, MemoryRecordHistory } from "./MemoryRecordAudit.js";
import { use_memory_input_guard } from "./MemoryLeaveGuard.js";

/** 页面仅缓存当前读取版本和本机表单，写入失败保留草稿与幂等请求身份。 */
export function MemoryRecordDetail({ power, ui, scope, kind, agent_id, workspace_id, initial_memory_id, initial_create = false, on_cancel_create, on_created }: MemoryRecordsViewProps) {
  const { Button, Callout, EmptyState, Field, Inline, Input, ItemMenu, LoadingState, Markdown, Textarea } = ui.components;
  const routing = { scope, ...(agent_id ? { agent_id } : {}), ...(workspace_id ? { workspace_id } : {}) };
  const [memory_id, set_memory_id] = useState(initial_memory_id ?? "");
  const [record, set_record] = useState<MemoryRecord>();
  const [loading, set_loading] = useState(!initial_create);
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  const [mode, set_mode] = useState<"read" | "edit" | "sources" | "history">(initial_create ? "edit" : "read");
  const editing = mode === "edit";
  const [draft, set_draft] = useState("");
  const [draft_title, set_draft_title] = useState("");
  const [base, set_base] = useState<{ /** 原始内容，用于判断未保存修改。 */ content: string; /** 原始知识标题。 */ title: string; /** 实际读取的并发版本。 */ version: string }>({ content: "", title: "", version: "" });
  const [busy, set_busy] = useState(false);
  const busy_ref = useRef(false);
  const request_id = useRef(crypto.randomUUID());
  const [created, set_created] = useState<string>();
  const [returning, set_returning] = useState(false);
  const dirty = editing && (draft !== base.content || draft_title !== base.title);
  const noun = kind === "agreement" ? "约定" : "知识";
  use_memory_input_guard(() => ({ dirty, busy: busy_ref.current }));
  useEffect(() => {
    if (!memory_id) { set_loading(false); return; }
    let disposed = false;
    set_loading(true); set_error("");
    void power.invoke<MemoryReadResult>("memory.read", { routing, payload: { memory_id } })
      .then((result) => {
        if (disposed) return;
        set_record(result.memory ?? undefined);
        if (!result.memory) set_error("记忆已删除或不可用");
      }).catch((reason) => { if (!disposed) set_error(String(reason)); }).finally(() => { if (!disposed) set_loading(false); });
    return () => { disposed = true; };
  }, [power, scope, kind, agent_id, workspace_id, memory_id, revision, ui.revision]);
  useEffect(() => { if (created && !busy) { set_created(undefined); on_created?.(created); } }, [created, busy, on_created]);
  useEffect(() => { if (returning && !editing && !busy) on_cancel_create?.(); }, [returning, editing, busy, on_cancel_create]);
  const change = (value: string, title = false) => {
    if (title) set_draft_title(value); else set_draft(value);
    request_id.current = crypto.randomUUID();
  };
  const begin_edit = (current: MemoryRecord) => {
    const title = current.kind === "knowledge" ? current.title : "";
    set_base({ content: current.content, title, version: current.version });
    set_draft(current.content); set_draft_title(title); set_mode("edit"); request_id.current = crypto.randomUUID();
  };
  const leave_editor = async () => {
    if (busy_ref.current) return;
    if (dirty && !await ui.confirm({ title: "放弃未保存的修改？", action: "放弃修改" })) return;
    set_mode("read"); set_error("");
    if (!memory_id) set_returning(true);
  };
  const save = async () => {
    if (busy_ref.current || !draft.trim() || (kind === "knowledge" && !draft_title.trim())) return;
    if (memory_id && (loading || !record || record.version !== base.version)) return;
    busy_ref.current = true; set_busy(true); set_error("");
    try {
      const receipt = await power.invoke<MemoryWriteResult>(memory_id ? "memory.update" : "memory.remember", { routing, payload: {
        ...(memory_id ? { memory_id, expected_version: base.version } : { scope, kind }),
        content: draft, ...(kind === "knowledge" ? { title: draft_title } : {}), request_id: request_id.current,
      } });
      if (receipt.status !== "committed" && receipt.status !== "unchanged") throw new Error("操作尚未提交");
      const saved_id = receipt.record.memory_id;
      if ("content" in receipt.record) set_record(receipt.record);
      set_base({ content: draft, title: draft_title, version: receipt.record.version });
      set_mode("read"); set_memory_id(saved_id);
      request_id.current = crypto.randomUUID(); ui.invalidate();
      ui.toast({ type: "success", message: receipt.status === "unchanged" ? "内容未变" : "已保存" });
      if (!memory_id) set_created(saved_id);
    } catch (reason) { set_error(String(reason)); }
    finally { busy_ref.current = false; set_busy(false); }
  };
  const forget = async () => {
    if (!record || busy_ref.current || editing) return;
    if (!await ui.confirm({ title: `删除这条${noun}？`, description: "退出普通召回与约定加载，保留审计历史。", action: "删除", destructive: true })) return;
    busy_ref.current = true; set_busy(true); set_error("");
    try {
      const receipt = await power.invoke<MemoryWriteResult>("memory.forget", { routing, payload: { memory_id: record.memory_id, expected_version: record.version, request_id: request_id.current } });
      if (receipt.status !== "committed" && receipt.status !== "unchanged") throw new Error("删除尚未提交");
      set_record(undefined); set_error("记忆已删除"); ui.invalidate(); request_id.current = crypto.randomUUID();
    } catch (reason) { set_error(String(reason)); }
    finally { busy_ref.current = false; set_busy(false); }
  };
  const stale = editing && !!record && base.version !== record.version;
  return <article data-memory-record="" style={{ width: "100%", maxWidth: "56rem", minWidth: 0, marginInline: "auto", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
    {mode !== "edit" && record ? <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", minWidth: 0 }}>
      <div>{mode === "sources" || mode === "history" ? <Button on_click={() => set_mode("read")}>返回正文</Button> : null}</div>
      {mode === "read" && record ? <Inline><Button disabled={busy || loading} on_click={() => begin_edit(record)}>编辑</Button>
        <ItemMenu label="更多记忆操作" actions={[
          { action_id: "sources", label: "来源", disabled: busy, on_select: () => set_mode("sources") },
          { action_id: "history", label: "版本历史", disabled: busy, on_select: () => set_mode("history") },
          { action_id: "refresh", label: "刷新", disabled: busy || loading, on_select: () => set_revision((value) => value + 1) },
          { action_id: "delete", label: "删除", disabled: busy || loading, destructive: true, separator_before: true, on_select: () => void forget() },
        ]} /></Inline> : null}
    </header> : null}
    {error ? <Callout tone="danger">{error}{!record && !initial_create ? <Button disabled={loading} on_click={() => set_revision((value) => value + 1)}>重试读取</Button> : null}</Callout> : null}
    {editing ? <div style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      {kind === "knowledge" ? <Field label="标题"><Input value={draft_title} disabled={busy} on_value_change={(value) => change(value, true)} /></Field> : null}
      {stale ? <Callout tone="warning">记录已有更新，当前草稿仍基于原版本。请先核对最新正文。<details><summary>最新正文</summary><Markdown text={record!.content} /></details>
        <Button disabled={busy} on_click={async () => {
          if (await ui.confirm({ title: "重新编辑最新版本？", description: "这会放弃当前草稿，并以已读取的最新正文开始编辑。", action: "重新编辑" })) begin_edit(record!);
        }}>以最新正文重新编辑</Button>
      </Callout> : null}
      <Field label="内容"><Textarea value={draft} rows={12} disabled={busy} on_value_change={(value) => change(value)} /></Field>
      <Inline><Button variant="primary" disabled={busy || stale || (!!memory_id && (loading || !record)) || !draft.trim() || (kind === "knowledge" && !draft_title.trim())} on_click={() => void save()}>{busy ? "保存中…" : "保存"}</Button>
        <Button disabled={busy} on_click={() => void leave_editor()}>取消</Button></Inline>
    </div> : record ? mode === "sources" ? <MemoryRecordSources record={record} ui={ui} />
      : mode === "history" ? <MemoryRecordHistory record={record} power={power} ui={ui} scope={scope} kind={kind} agent_id={agent_id} workspace_id={workspace_id} />
      : <section aria-label="记忆正文" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
        {record.kind === "knowledge" ? <h1 style={{ margin: 0, fontSize: "var(--text-2xl, 1.5rem)", lineHeight: 1.4, fontWeight: 600, overflowWrap: "anywhere" }}>{record.title}</h1> : null}
        <p style={{ margin: 0, fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{memory_scope_label(scope)} · {noun} · {memory_time(record.updated_at)}</p>
        <Markdown text={record.content} />
      </section>
      : loading ? <LoadingState label="正在读取记忆…" /> : !error ? <EmptyState title="编辑已结束" action={!on_cancel_create ? <Button on_click={() => { set_draft(""); set_draft_title(""); set_mode("edit"); }}>继续新增</Button> : undefined} /> : null}
  </article>;
}
