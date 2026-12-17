/**
 * city agent chat TUI 内部数据类型。
 *
 * 关键点（中文）
 * - 只定义 Chat TUI 自己拥有的交互状态。
 * - 会话消息直接使用 @downcity/agent 的 canonical SessionMessage，不在此复制。
 */

/** 审批面板展示的一条真实请求明细。 */
export interface ApprovalPanelDetail {
  /** 明细字段的短标签。 */
  label: string;
  /** 明细字段的可读值。 */
  value: string;
}

/** 审批面板的内部展示输入。 */
export interface ApprovalPanelOptions {
  /** 当前 Approval Interaction 的稳定标识。 */
  approval_id: string;
  /** 审批来源类别，用于区分普通 Tool 与 Shell 安全审批。 */
  approval_type: "tool" | "shell";
  /** 当前请求的真实 Tool 注册名称。 */
  tool_name: string;
  /** 从审批请求直接投影出的展示明细。 */
  details: ApprovalPanelDetail[];
  /** 用户完成批准或拒绝选择后的回调。 */
  on_decide: (decision: "approve" | "deny") => void;
}

/**
 * 当前 TUI 本地排队的用户输入。
 *
 * 关键点（中文）
 * - 排队输入尚未提交到远端 Session，因此不会被当前 Turn 合并为 steer。
 * - 协调器在当前 Turn 成功结束后按 FIFO 顺序把它们作为独立 Turn 提交。
 */
export interface QueuedInput {
  /** 仅在当前 TUI 进程内唯一的排队条目 ID。 */
  id: string;
  /** 用户提交的、已标准化的完整输入文本。 */
  text: string;
}

/**
 * TUI 应用状态。
 */
export interface AppState {
  /** 当前 Agent 的用户可见名称，不含路由 ID。 */
  agent_name: string;

  /** 当前 session id。 */
  session_id: string;

  /**
   * 当前 session 可读标题。
   *
   * 关键点（中文）
   * - 由远程 session 的 `AgentSessionInfo.title` 提供。
   * - 标题可能为空，UI 层需回退到占位文案。
   */
  session_title?: string;

  /** 会话尚未就绪时保留编辑能力，暂停提交。创建失败可返回原会话，读取失败只重试读取。 */
  session_transition?: "creating" | "opening" | "create_failed" | "open_failed";

  /** 当前 Session 已接受的模型可读名称；快照加载前为空。 */
  model_label?: string;

  /** 是否正在等待助手回复。 */
  is_executing: boolean;
  /** 原 Turn 或接收、收尾尚未释放；停止与输入队列不能依赖活动展示。 */
  live_execution: boolean;

  /** 本地已提交输入、仍在等待远端权威结果，期间新消息进入本地队列。 */
  prompt_pending: boolean;

  /**
   * Transcript 相对最新内容向上偏移的行数。
   * 0 表示跟随最新消息，大于 0 表示用户正在查看历史。
   */
  transcript_scroll_offset: number;
}
