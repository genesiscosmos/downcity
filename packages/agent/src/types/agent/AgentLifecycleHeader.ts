/** Agent 日志的有界生命周期头；与完整日志一次原子提交，不另建可漂移索引。 */
export interface AgentLifecycleHeader {
  /** 固定协议版本，用于拒绝未知格式。 */
  version: 1;
  /** 此原子日志的正式记录种类。 */
  kind: "delegation" | "completion";
  /** 委派或完成事件的稳定标识。 */
  record_id: string;
  /** 完成事件所属永久会话；准备期委派可省略。 */
  session_id?: string;
  /** 完成事件所属 Turn；准备期委派可省略。 */
  turn_id?: string;
  /** 当前日志是否仍保护执行或投递。 */
  pending: boolean;
  /** 由拥有者解释的正式路由依赖，不包含任意 JSON 字段。 */
  agent_ids: string[];
}
