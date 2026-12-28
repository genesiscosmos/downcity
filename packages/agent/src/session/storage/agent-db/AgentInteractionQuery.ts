/** Worker 的交互查询。单次快照投影受信来源和交互，不加载工具输入输出。 */
import type { SessionSql } from "@/types/store/SessionSql.js";
import type { AgentSessionRecord } from "@/types/store/AgentSessionDatabase.js";
import type { SessionInteractionQuery } from "@/types/store/SessionStore.js";
import { project_agent_interaction } from "../SessionInteractionReader.js";
import { decode_session_record } from "./AgentSessionRelations.js";

/** 在固定读命令上携带查询范围。 */
export interface InteractionRead {
  /** Worker 交互记录通道。 */
  command: "pending_records";
  /** 显式历史条件，包含归档；省略时只查活动 pending。 */
  history?: SessionInteractionQuery;
  /** 单个会话视图请求的 pending 范围。 */
  session_id?: string;
}

/** 查询只接受固定字段；所有条件取交集。 */
export function read_interactions(database: SessionSql, operation: InteractionRead) {
  const query = operation.history;
  if (query && !query.session_id && !query.interaction_id && !query.status) throw new Error("session_interaction_query_invalid");
  const conditions = query ? [] : ["i.status = 'pending'", "s.archived = 0"];
  if (!query) {
    conditions.push(`(m.state = 'streaming' OR EXISTS (SELECT 1 FROM message_parts tail
      WHERE tail.session_key = m.session_key AND tail.message_id = m.message_id AND tail.sequence > m.stable_part_sequence))`);
    if (!operation.session_id) conditions.push(`EXISTS (SELECT 1 FROM messages active
      WHERE active.session_key = s.session_key AND active.role = 'agent' AND active.state = 'streaming')`);
  }
  const args: string[] = [];
  function filter(column: string, value?: string) {
    if (value === undefined) return;
    conditions.push(`${column} = ?`);
    args.push(value);
  }
  filter("s.session_id", query?.session_id ?? operation.session_id);
  filter("i.status", query?.status);
  filter("s.type", query?.session_type);
  filter("i.turn_id", query?.turn_id);
  filter("i.interaction_id", query?.interaction_id);
  filter("i.tool_call_id", query?.tool_call_id);
  return database.prepare(`SELECT s.*, i.snapshot FROM session_interactions i
    JOIN sessions s USING(session_key) JOIN message_parts p USING(session_key, part_id)
    JOIN messages m USING(session_key, message_id) WHERE ${conditions.join(" AND ")}
    ORDER BY s.session_key, m.sequence, p.sequence, i.position`).all(...args).map(entry => {
      const record = entry as unknown as AgentSessionRecord;
      return project_agent_interaction(record.session_id, record.type, JSON.parse(String(entry.snapshot)), false,
        decode_session_record(record));
    });
}
