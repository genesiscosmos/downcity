/** Memory 追溯视图：创建位置与历史复用正文区域，历史按需读取，离开后释放异步状态。 */
import { useEffect, useState } from "react";
import type { MemoryRecord } from "../types/MemoryRecord.js";
import type { MemoryRecordsViewProps } from "../types/MemoryRenderer.js";
import { memory_time } from "./MemoryPresentation.js";

/** 仅展示宿主固化的首次创建位置和时间，不读取会话正文。 */
export function MemoryRecordOrigin({ record }: {
  /** 当前记录以及首次创建归属。 */ record: MemoryRecord;
}) {
  const fields = [["Agent", record.agent_id], ["Session", record.session_id], ["类型", record.session_type],
    ["创建时间", memory_time(record.created_at)], ["更新时间", memory_time(record.updated_at)]];
  return <section aria-label="创建信息" style={{ display: "flex", flexDirection: "column", gap: "1.25rem", minWidth: 0 }}>
    <h2 style={{ margin: 0, fontSize: "var(--text-sm, .875rem)", fontWeight: 500 }}>创建信息</h2>
    {fields.filter(([, value]) => value).map(([label, value]) => <section key={label}>
      <p style={{ margin: "0 0 .375rem", fontSize: "var(--text-xs, .75rem)", color: "var(--muted-foreground)" }}>{label}</p>
      <p style={{ margin: 0, overflowWrap: "anywhere" }}>{value}</p>
    </section>)}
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
