/** Memory 追溯视图：按标签内的资源身份单独读取创建信息或历史，正文不进入标签快照。 */
import { useEffect, useState } from "react";
import type { MemoryRecord } from "../types/MemoryRecord.js";
import type { PowerViewComponentProps } from "@downcity/city/power/react";
import type { MemoryReadResult } from "../types/MemoryProtocol.js";
import { memory_time } from "./MemoryPresentation.js";

/** 仅展示宿主固化的首次创建位置和时间，不读取会话正文。 */
function MemoryRecordOrigin({ record }: {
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

/** 每个追溯标签只读取自己的数据，刷新和释放不影响正文编辑。 */
export function memory_audit_view({ input, power, ui }: PowerViewComponentProps) {
  const { Button, Callout, EmptyState, LoadingState, Markdown, Page } = ui.components;
  const { scope, agent_id, workspace_id, memory_id, section } = input;
  const [history, set_history] = useState<MemoryRecord[]>();
  const [error, set_error] = useState("");
  const [revision, set_revision] = useState(0);
  useEffect(() => {
    let disposed = false;
    set_error("");
    const routing = { scope, ...(agent_id ? { agent_id } : {}), ...(workspace_id ? { workspace_id } : {}) };
    const request = { routing, payload: { memory_id } };
    const read = section === "origin"
      ? power.invoke<MemoryReadResult>("memory.read", request).then(result => result.memory ? [result.memory] : [])
      : power.invoke<{ records: MemoryRecord[] }>("memory.history", request).then(result => result.records);
    void read.then(records => { if (!disposed) set_history(records); })
      .catch(reason => { if (!disposed) set_error(String(reason)); });
    return () => { disposed = true; };
  }, [power, scope, agent_id, workspace_id, memory_id, section, revision, ui.revision]);
  return <Page>
    {error ? <Callout tone="danger">{error}<Button on_click={() => set_revision(value => value + 1)}>重试</Button></Callout>
      : !history ? <LoadingState label="正在读取…" />
      : section === "origin" ? history[0] ? <MemoryRecordOrigin record={history[0]} /> : <EmptyState title="记忆已不可用" size="compact" />
      : history.length ? history.map((item) => <details key={item.version} style={{ paddingBlock: ".75rem" }}>
        <summary style={{ cursor: "pointer", fontSize: "var(--text-xs, .75rem)", overflowWrap: "anywhere" }}>{memory_time(item.updated_at)} · {item.state === "active" ? "有效记录" : item.state === "deleted" ? "已删除" : "已失效"}</summary>
        <div style={{ paddingTop: "1rem", minWidth: 0 }}>{item.state === "active" ? <>
          {item.kind === "knowledge" ? <h3 style={{ margin: "0 0 .75rem", fontSize: "var(--text-sm, .875rem)", fontWeight: 500 }}>{item.title}</h3> : null}
          <Markdown text={item.content} />
        </> : <p>该版本不参与普通召回。</p>}</div>
      </details>) : <EmptyState title="暂无历史版本" size="compact" />}
  </Page>;
}
