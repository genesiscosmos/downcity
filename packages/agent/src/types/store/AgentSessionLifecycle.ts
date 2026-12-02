/** Worker 返回的非归档生命周期小字段；不携带消息 Parts、meta 或交互请求正文。 */
export interface AgentSessionLifecycleEvidence {
  /** canonical User Turn、流式 Agent 消息或未响应交互的证据种类。 */
  kind: "user_turn" | "streaming" | "pending_interaction";
  /** 证据所属会话的永久 UUID。 */
  session_id: string;
  /** 关联 Turn；缺失必须作为未知事实交给上层判断。 */
  turn_id: string | null;
  /** User/Agent 消息或交互的稳定标识。 */
  record_id: string;
}
