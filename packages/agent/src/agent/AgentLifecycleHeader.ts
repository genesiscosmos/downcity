/** Agent 拥有者的日志头编码；与原记录同文件原子发布，删除预检无需载入 query/结果/消息正文。 */
import type { SessionCompletionRecord } from "../types/agent/SessionCompletion.js";
import type { SessionDelegationRecord } from "../types/agent/SessionDelegation.js";
import type { AgentLifecycleHeader } from "../types/agent/AgentLifecycleHeader.js";
import type { SessionMessageMeta } from "@downcity/type";

/** 固定预算防止异常路由头退化为无限正文；不能截断后冒充完整证据。 */
export const AGENT_LIFECYCLE_HEADER_BYTES = 16 * 1024;

/** 只有 descriptor.parent 与输入 from=session 是路由，其余业务值保持不透明。 */
export function completion_lifecycle_header(record: SessionCompletionRecord): AgentLifecycleHeader {
  const ids = new Set<string>();
  if (record.parent?.agent_id) ids.add(record.parent.agent_id);
  const collect = (meta?: SessionMessageMeta): void => {
    if (meta?.from?.kind === "session") ids.add(meta.from.agent_id);
  };
  for (const message of record.event.messages) {
    if (message.role === "user") collect(message.meta);
    else for (const part of message.parts ?? []) if (part.type === "input") collect(part.meta);
  }
  return { version: 1, kind: "completion", record_id: record.event.completion_id, session_id: record.event.session_id,
    turn_id: record.event.turn_id, pending: record.state !== "delivered", agent_ids: [...ids] };
}

/** 委派的执行和投递两部分均未收口时保持保护。 */
export function delegation_lifecycle_header(record: SessionDelegationRecord): AgentLifecycleHeader {
  return { version: 1, kind: "delegation", record_id: record.delegation_id,
    pending: ["pending", "running"].includes(record.execution_state) || record.delivery_state === "pending", agent_ids: [record.caller.agent_id] };
}

/** 首行独立可验证，整份内容仍是合法 JSON；每次状态变更与头一起原子替换。 */
export function encode_lifecycle_record(record: SessionCompletionRecord | SessionDelegationRecord, header: AgentLifecycleHeader): string {
  const prefix = JSON.stringify({ lifecycle_header: header });
  if (Buffer.byteLength(prefix, "utf8") >= AGENT_LIFECYCLE_HEADER_BYTES) throw new Error("lifecycle_header_budget_exceeded");
  // 恢复读入的旧头必须移除，避免后续字段覆盖新首行头。
  const { lifecycle_header: _previous, ...content } = record as unknown as Record<string, unknown>;
  return `${prefix.slice(0, -1)},\n${JSON.stringify(content).slice(1)}`;
}
