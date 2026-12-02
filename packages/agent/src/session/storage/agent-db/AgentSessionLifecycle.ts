/**
 * Agent 删除预检使用的 canonical 生命周期只读 SQL 投影。
 * 仅返回非归档会话的 Turn 身份、streaming 状态与 pending interaction ID；
 * SQLite 内部只检查工具交互的固定 JSON 路径，不返回任何 Parts 正文或工具输入输出。
 */
import type { AgentSessionLifecycleEvidence } from "@/types/store/AgentSessionLifecycle.js";
import type { AgentSessionDatabase } from "./AgentSessionDatabase.js";

/** 同一短只读事务投影当前证据，不更新状态或额外维护生命周期索引。 */
export function read_agent_session_lifecycle(owner: AgentSessionDatabase): AgentSessionLifecycleEvidence[] {
  return owner.read(database => database.prepare(`
    SELECT 'user_turn' AS kind, s.session_id, m.turn_id, m.message_id AS record_id
      FROM sessions s JOIN messages m ON m.session_key = s.session_key
      WHERE s.archived = 0 AND m.role = 'user'
    UNION ALL
    SELECT 'streaming' AS kind, s.session_id, m.turn_id, m.message_id AS record_id
      FROM sessions s JOIN messages m ON m.session_key = s.session_key
      WHERE s.archived = 0 AND m.role = 'agent' AND m.state = 'streaming'
    UNION ALL
    SELECT 'pending_interaction' AS kind, s.session_id, m.turn_id,
      COALESCE(json_extract(i.value, '$.interaction_id'), p.part_id) AS record_id
      FROM sessions s JOIN messages m ON m.session_key = s.session_key
      JOIN message_parts p ON p.session_key = m.session_key AND p.message_id = m.message_id
      JOIN json_each(p.content, '$.interactions') i
      WHERE s.archived = 0 AND m.role = 'agent' AND p.type = 'tool'
        AND json_extract(i.value, '$.status') = 'pending'
  `).all() as unknown as AgentSessionLifecycleEvidence[]);
}
