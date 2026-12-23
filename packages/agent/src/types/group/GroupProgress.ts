/** 混合决策持久化协议。只保存消息引用和可核对的判断，不记录私有推理。 */
export interface GroupProgress {
  /** 尚在处理的用户消息和补充条件，按输入顺序排列。 */
  readonly requests: readonly string[];
  /** 有效成员发言的消息 ID，不把执行错误或计划当作实际交付。 */
  readonly evidence: readonly string[];
  /** 限定参与范围；空数组表示未限定。 */
  readonly scope: readonly string[];
  /** 用户明确排除的成员 ID。 */
  readonly excluded: readonly string[];
  /** 本次用户是否要求先阅读对方观点再回应。 */
  readonly discussion: boolean;
  /** 尚需顺次投递的点名成员 ID，允许 A、B、A 重复。 */
  readonly order: readonly string[];
  /** 可并行但仍需本人完成的明确分工。 */
  readonly required: readonly string[];
  /** 已发生的连续无有效进展次数。 */
  readonly stalled: number;
  /** 当前请求累计使用的决策接口次数（包括重试）。 */
  readonly calls: number;
  /** 累计决策耗时（毫秒）；并行等待只计一次，不包含正式答复和等待用户审批的时间。 */
  readonly elapsed_ms: number;
}

/** 成员视角的公开意愿记录，按目标消息的快照失效。 */
export interface SpeakingIntent {
  /** 在当前群中的稳定身份。 */
  readonly agent_id: string;
  /** 判定时针对的群消息 ID。 */
  readonly reply_to: string;
  /** 意愿类别只用于调度，不替正式成员预设观点。 */
  readonly contribution: "answer" | "challenge" | "extend" | "resolve" | "pass";
}

/** 每轮决策留下可追踪的行动与检查点。 */
export interface HybridDecision {
  /** 触发本轮发言、等待或停止的理由。 */
  readonly action: "assigned" | "volunteer" | "review" | "complete" | "silent" | "waiting" | "blocked" | "paused";
  /** 持久检查点，与本次投递结果共同推进。 */
  readonly progress: GroupProgress;
  /** 候选人根据各自可见对话独立给出的意愿；明确指派、缺少本人模型时不生成记录。 */
  readonly intents: readonly SpeakingIntent[];
  /** 未能满足的事项，只有确实需要用户介入时显示。 */
  readonly blocker?: string;
}
