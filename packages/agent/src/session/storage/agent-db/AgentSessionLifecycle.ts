/**
 * Agent 删除预检使用的 canonical 生命周期只读 SQL 投影。
 * 仅返回非归档会话的 Turn 身份、streaming 状态与 pending interaction ID；
 * SQLite 内部只检查工具交互的固定 JSON 路径，不返回任何 Parts 正文或工具输入输出。
 */
import type { AgentSessionLifecycleEvidence } from "@/types/store/AgentSessionLifecycle.js";
import type { SessionSqlOwner } from "./SessionSqlOwner.js";

/** 同一短只读事务投影当前证据，不更新状态或额外维护生命周期索引。 */
export function read_agent_session_lifecycle(owner: SessionSqlOwner): AgentSessionLifecycleEvidence[] {
  return owner.read(database => database.prepare(`
    SELECT 'user_turn' AS kind, s.session_id, m.turn_id, m.message_id AS record_id
      FROM sessions s JOIN messages m ON m.session_key = s.session_key
      WHERE s.archived = 0 AND m.role = 'user'
    UNION ALL
    SELECT 'streaming' AS kind, s.session_id, m.turn_id, m.message_id AS record_id
      FROM sessions s JOIN messages m ON m.session_key = s.session_key
      WHERE s.archived = 0 AND m.role = 'agent' AND m.state = 'streaming'
    UNION ALL
    SELECT 'pending_interaction' AS kind, s.session_id, i.turn_id, i.interaction_id AS record_id
      FROM sessions s JOIN session_interactions i USING(session_key)
      WHERE s.archived = 0 AND i.status = 'pending'
  `).all() as unknown as AgentSessionLifecycleEvidence[]);
}
