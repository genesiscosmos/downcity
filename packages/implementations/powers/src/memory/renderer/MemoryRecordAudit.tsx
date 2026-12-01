/** Memory 追溯视图：来源与历史临时占用正文区域，历史按需读取，离开后释放异步状态。 */
import { useEffect, useState } from "react";
import type { MemoryRecord } from "../types/MemoryRecord.js";
import type { MemoryRecordsViewProps } from "../types/MemoryRenderer.js";
import { memory_time } from "./MemoryPresentation.js";

/** 来源标签表达捕获性质，不代表事实已经验证。 */
function source_label(source: MemoryRecord["sources"][number]): string {
  return source.source_type === "management_input" ? "直接管理输入" : source.source_type === "request" ? "保存请求"
    : source.source_type === "task_fact" ? "任务记录" : source.role === "user" ? "用户原文" : "原始资料";
}

/** 来源只使用当前记录已经绑定的证据，不重新请求或拼接会话历史。 */
export function MemoryRecordSources({ record, ui }: {
  /** 已读版本及其宿主绑定来源。 */ record: MemoryRecord;
  /** 原生空状态组件。 */ ui: MemoryRecordsViewProps["ui"];
}) {
  const { EmptyState } = ui.components;
  return <section aria-label="记忆来源" style={{ display: "flex", flexDirection: "column", gap: "1.25rem", minWidth: 0 }}>
    <h2 style={{ margin: 0, fontSize: "var(--text-sm, .875rem)", fontWeight: 500 }}>来源</h2>
    {record.sources.length ? record.sources.map((source) => <section key={source.source_id}>
      <p style={{ margin: "0 0 .375rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{source_label(source)}</p>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.75 }}>{source.excerpt ?? source.note ?? "未保留来源摘录"}</p>
    </section>) : <EmptyState title="暂无来源" size="compact" />}
  </section>;
}

/** 历史只在用户进入时加载，正文与当前记录隔离；迟到读取不能更新已经离开的页面。 */
export function MemoryRecordHistory({ record, power, ui, scope, agent_id, workspace_id }: MemoryRecordsViewProps & {
  /** 当前记录身份，用于精确读取原版本历史。 */ record: MemoryRecord;
}) {
  const { Button, Callout, EmptyState, LoadingState, Markdown } = ui.components;
  const [history, set_history] = useState<MemoryRecord[]>();
  const [loading, set_loading] = useState(true);
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  useEffect(() => {
    let disposed = false;
    set_loading(true); set_error("");
    const routing = { scope, ...(agent_id ? { agent_id } : {}), ...(workspace_id ? { workspace_id } : {}) };
    void power.invoke<{ records: MemoryRecord[] }>("memory.history", { routing, payload: { memory_id: record.memory_id } })
      .then((result) => { if (!disposed) set_history(result.records); })
      .catch((reason) => { if (!disposed) set_error(String(reason)); })
      .finally(() => { if (!disposed) set_loading(false); });
    return () => { disposed = true; };
  }, [power, scope, agent_id, workspace_id, record.memory_id, record.version, revision]);
  return <section aria-label="版本历史" style={{ minWidth: 0 }}>
    <h2 style={{ margin: "0 0 1rem", fontSize: "var(--text-sm, .875rem)", fontWeight: 500 }}>版本历史</h2>
    {loading ? <LoadingState label="正在读取历史…" /> : error ? <Callout tone="danger">{error}<Button on_click={() => set_revision((value) => value + 1)}>重试</Button></Callout>
      : history?.length ? history.map((item) => <details key={item.version} style={{ paddingBlock: ".75rem" }}>
        <summary style={{ cursor: "pointer", fontSize: "var(--text-xs, .75rem)", overflowWrap: "anywhere" }}>{memory_time(item.updated_at)} · {item.state === "active" ? "有效记录" : item.state === "deleted" ? "已删除" : "已失效"}</summary>
        <div style={{ paddingTop: "1rem", minWidth: 0 }}>{item.state === "active" ? <>
          {item.kind === "knowledge" ? <h3 style={{ margin: "0 0 .75rem", fontSize: "var(--text-sm, .875rem)", fontWeight: 500 }}>{item.title}</h3> : null}
          <Markdown text={item.content} />
        </> : <p>该版本不参与普通召回。</p>}</div>
      </details>) : <EmptyState title="暂无历史版本" size="compact" />}
  </section>;
}
