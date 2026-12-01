/** Presentation 已发布来源与资源失败的持久化事实；均由宿主与 canonical 消息核对。 */
export interface PresentationPublication {
  /** 实际发布调用所属 Agent，来自 PowerContext。 */
  agent_id: string;
  /** 实际 Session 持久化分区。 */
  session_type: string;
  /** 实际 Session 稳定标识。 */
  session_id: string;
  /** 原始调用 Turn；不得以打开消息时的当前轮替换。 */
  turn_id: string;
  /** 原始模型工具调用标识，不能用客户端临时 ID 替代。 */
  tool_call_id: string;
  /** 已校验 OpenUI 正文 SHA-256，反馈必须对应同一内容。 */
  content_hash: string;
}
export interface PresentationResourceFailure {
  /** 同一已发布界面与规范资源的稳定去重键。 */
  id: string;
  /** 绑定的 canonical 消息。 */
  message_id: string;
  /** 绑定的 canonical view Part。 */
  part_id: string;
  /** 原工具调用标识，用于用户/模型回查真实来源。 */
  tool_call_id: string;
  /** 原 Turn；失败永远不漂移到后续运行轮。 */
  turn_id: string;
  /** 脱敏资源描述，不保存 URL query、fragment 或响应正文。 */
  resource: string;
  /** 浏览器首次报告失败的时间，仅表示观测时间。 */
  observed_at: string;
  /** pending 可原参数恢复投递；saved 已保留供后续 system 投影，delivered 原轮已持久化接收。 */
  status: "pending" | "saved" | "delivered";
}
