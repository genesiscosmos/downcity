/** 独立于聊天生成的结构化判断协议；Agent 和 Group 共享客户端接口。 */
/** 决策模型输入，与 Downtown 的 boolean decision 协议一致。 */
export interface DecisionInput {
  /** JSON 序列化的群聊上下文；不包含成员工具或执行权限。 */
  readonly state: { /** 状态载荷类型。 */ type: "text"; /** 完整判定上下文。 */ text: string };
  /** 一次只提交群判断或一名成员自己的意愿问题。 */
  readonly questions: Array<{
    /** 问题稳定标识，以 JSON 数组编码作用域及判断项。 */ id: string;
    /** 成员选择只需要布尔判断。 */ type: "boolean";
    /** 当前因子或自动接力的布尔判定要求。 */ instructions: string;
  }>;
}

/** 决策模型返回的答案；value 为 unknown，使用前严格校验。 */
export interface DecisionResult {
  /** 必须恰好覆盖输入的全部问题。 */
  readonly answers: readonly {
    /** 必须与输入 questions 中某个问题的 id 完全一致。 */ readonly question_id: string;
    /** boolean 问题的值；策略拒绝非布尔值。 */ readonly value: unknown;
    /** 所选 value 的可选置信度，范围为 0–1，用于候选排序。 */
    readonly probability?: number;
  }[];
}

/** 已绑定模型 ID 和鉴权上下文的决策客户端，不依赖聊天模型协议。 */
export interface DecisionModel {
  /** 执行一次结构化决策，取消信号不进入上游业务载荷。 */
  decision(input: DecisionInput, signal: AbortSignal): Promise<DecisionResult>;
}

