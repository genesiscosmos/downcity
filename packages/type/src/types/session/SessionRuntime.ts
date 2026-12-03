/**
 * Session 当前进程的执行投影。阶段描述当前活动，生命周期保护覆盖尚未结束的 Turn。
 * 此协议不保存恢复输入或最终结果；Retry 能力只来自仍有效的内存绑定。
 */
import type { SessionModelRetry } from "./SessionModelRetry.js";

/** 当前执行阶段；闲置的可重试失败已完成原 Turn。 */
export type SessionRuntimeState = "idle" | "running" | "failed" | "waiting_input";

/** 最终 ModelCall 的互斥输入来源预算；不代表 Provider 分词或计费。 */
export interface SessionContextSourceEstimate {
  /** 使用 RequestTokenEstimate 的文本和原生图片规则。 */
  method: "request_token_estimate";
  /** 实际发送的系统内容，含注入的环境、记忆和 Skills。 */
  system: number;
  /** 本次发送的工具名称、描述和输入 schema。 */
  tool_definitions: number;
  /** 用户与助手的文字、摘要和保留的推理；排除单列内容。 */
  conversation: number;
  /** 历史工具调用名称、参数及其协议内容。 */
  tool_calls: number;
  /** 保留的工具返回文字、结构化数据及结果封装，排除媒体。 */
  tool_results: number;
  /** 实际发送的原生文件或图片，不包含磁盘上未发送的正文。 */
  attachments: number;
  /** 消息封装、固定消息预算及输出格式约束；不计采样或输出上限。 */
  other: number;
  /** 上述七类的和；构成比例只使用此分母，不按实际 input_tokens 归一。 */
  total_tokens: number;
}

/** 最近一次已提交模型响应的实际输入用量；每个模型 step 覆盖，不累计会话计费。 */
export interface SessionContextUsage {
  /** 唯一数据来源为本次请求的 Provider model_usage；不回退请求估算。 */
  source: "provider_usage";
  /** 同一 request_id 的最终请求来源估算；历史记录缺失时不回填。 */
  source_estimate?: SessionContextSourceEstimate;
  /** 同一 Session 数据库分配的提交顺序；不依赖测量时间或运行实例。 */
  commit_order: number;
  /** 实际 usage 被接受的 Unix 毫秒时间；用于说明数据属于最近已完成请求。 */
  measured_at: number;
  /** 请求所属 Turn；保留身份以区分之后的输入、取消和恢复。 */
  turn_id: string;
  /** 模型 step 标识；手动重试同一步时可保持不变。 */
  step_id: string;
  /** 此次 Provider 请求尝试的唯一标识；自动或手动重试各自独立。 */
  request_id: string;
  /** 请求开始时捕获的实际模型 ID；不随之后的模型配置改变。 */
  model_id: string;
  /** 请求开始时捕获的模型友好名称；缺失时由界面展示准确 model_id。 */
  model_name?: string;
  /** Provider 实际报告的缓存命中输入；属于 input_tokens 子集，不重复计入占用。 */
  cached_input_tokens?: number;
  /** Provider 实际报告的本次生成输出；不参与输入窗口占比计算。 */
  output_tokens?: number;
  /** Provider 返回的完整 input_tokens，包含缓存输入，不加输出、不跨 step 累加。 */
  input_tokens: number;
  /** 此请求开始时捕获的实际模型窗口；缺少可靠正整数元数据时为 null。 */
  context_window: number | null;
}

/** 持久用量投影；空值只有携带更新 revision 时才代表显式失效。 */
export interface SessionContextUsageState {
  /** 数据库 Session revision；包含截断和清空，跨运行实例保持单调。 */
  revision: number;
  /** 保留响应中最近的实际用量；没有可靠事实时为 null。 */
  usage: SessionContextUsage | null;
}

/** 快照、实时 Mutation 与宿主消费者共用的最小运行视图。 */
export interface SessionRuntimeSnapshot {
  /** 同一 Session 进程现场的单调版本；实例变化后重新建立顺序。 */
  runtime_version: {
    /** 只代表本次 Session 内存实例，不是恢复授权。 */
    instance_id: string;
    /** 每次可见运行事实变化时递增，快照与事件共用。 */
    revision: number;
  };
  /** 当前是否自主推进、等待用户，或显示已结束的可重试模型失败。 */
  state: SessionRuntimeState;
  /** 仍有接收、活 Turn 或收尾资源需要保护；可停止，禁止释放和自动派发新 Turn。 */
  live_execution: boolean;
  /** 当前未完成的 Turn 标识；无 Turn 的维护执行不携带此字段。 */
  active_turn_id?: string;
  /** 当前连续回复已开始模型请求的 canonical Message；消费新输入或 Turn 结束后清除。 */
  reply_message_id?: string;
  /** 最近一次已提交响应的实际输入用量；缺省本身不表示删除持久事实。 */
  context_usage?: SessionContextUsage;
  /** 持久用量投影的 Session revision；显式清空同样携带版本。 */
  context_usage_revision?: number;
  /** 当前进程可操作的模型失败锚点；历史错误不提供此能力。 */
  model_retry?: SessionModelRetry;
  /** 当前无法确认持久化的故障；这是只读运行态，不代表错误或原结果已保存。 */
  recovery_error?: {
    /** 故障所属 Turn。 */
    turn_id: string;
    /** 已存在的消息位置；写入失败时可能为空。 */
    message_id?: string;
    /** 已确认的失败边界，不携带原异常或私密内容。 */
    operation: "model_response" | "tool_result" | "finalization";
  };
}
