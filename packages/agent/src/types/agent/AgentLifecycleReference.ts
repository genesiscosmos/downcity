/** Agent owner 生命周期只读证据；仅描述已有权威事实，不构造删除策略或恢复执行。 */
export interface AgentLifecycleReference {
  /** 未结束的工作、投递、交互，或无法证明已收口的 Turn / 存储。 */
  kind: "pending_delegation" | "pending_completion" | "pending_turn" | "pending_interaction" | "unknown_turn" | "unknown_storage";
  /** 权威记录和存储所属的 Agent 标识。 */
  owner_agent_id: string;
  /** 该证据保护的目标 Agent 标识。 */
  referenced_agent_id: string;
  /** 证据所属会话的永久标识；存储级故障时可省略。 */
  session_id?: string;
  /** 证据所属 Turn 标识；准备期或身份缺失时可省略。 */
  turn_id?: string;
  /** 委派、完成通知或交互的稳定标识，不包含消息正文。 */
  record_id?: string;
  /** 固定原因代码，说明待处理状态或无法判断的具体边界。 */
  reason?: string;
}

/** Workspace 既有待处理引用 API 的窄结果，继续保留稳定必填记录标识。 */
export interface AgentPendingReference {
  /** 尚未完成的委派执行或完成投递。 */
  kind: "pending_delegation" | "pending_completion";
  /** 权威记录所属 Agent 标识。 */
  owner_agent_id: string;
  /** 权威记录结构化路由所依赖的 Agent 标识。 */
  referenced_agent_id: string;
  /** 稳定的委派或完成事件标识。 */
  record_id: string;
}
