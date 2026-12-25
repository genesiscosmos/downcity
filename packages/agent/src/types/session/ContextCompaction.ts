/** 单次上下文摘要的输入单元及可观测诊断，不持久化聊天正文副本。 */
import type { StableContextUnit } from "./ContextCheckpoint.js";

/** 模型可见语义与 canonical 边界的关联。 */
export interface ContextSummaryUnit extends StableContextUnit {
  /** 经统一消息投影后供摘要使用的文本，不包含 UI 数据或附件二进制。 */
  text: string;
}

/** 同一份普通请求预算随选区、候选和终态传递，区别于摘要请求的独立窗口。 */
export interface CompactionPlanMetrics {
  /** 发起本次压缩时生效的 Checkpoint，未压缩时为 original。 */
  prefix_generation?: string;
  /** 从本轮压缩开始到记录事件的墙钟时间，包含重试。 */
  compaction_latency_ms?: number;
  /** 压缩前完整普通请求的估算输入。 */
  pre_compaction_estimated_tokens?: number;
  /** 普通请求可用输入预算；模型容量未知时为 null。 */
  regular_input_budget?: number | null;
  /** 当前触发方式允许发布的最大普通请求输入，包含最低收益限制。 */
  publish_limit_tokens?: number;
  /** 仅用于选取历史前缀的普通请求目标。 */
  target_input_tokens?: number;
  /** 用真实候选重装后的普通请求估算输入。 */
  post_compaction_estimated_tokens?: number;
  /** 固定 System 与工具等开销，不含历史与摘要。 */
  fixed_request_tokens?: number;
}

/** 未进入模型请求的决策不伪造调用次数、预算或历史位置。 */
export interface CompactionSkipped extends CompactionPlanMetrics {
  /** 本次规划未调用摘要模型。 */
  phase: "skipped";
  /** 可聚合的跳过原因，详细数据见 detail。 */
  reason: string;
  /** 可用于 Action 和超限错误的具体阻塞信息。 */
  detail: string;
  /** 当前模型未绑定时省略。 */
  model_id?: string;
  /** 在同一代次连续被冷却策略拦下的主动请求数。 */
  thrashing_count?: number;
}

/** 摘要请求的元信息；token 为保守字符估算而非 Provider 精确计数。 */
export interface CompactionAttempt extends CompactionPlanMetrics {
  /** 当前候选的批次序号，从 1 开始；同批缩选区重试不递增。 */
  batch?: number;
  /** 当前摘要模型标识。 */
  model_id: string;
  /** 本次调用的结果阶段。 */
  phase: "request" | "staged" | "completed" | "failed";
  /** 实际提交的 system 与 user 文本字符总量。 */
  input_characters: number;
  /** 单次摘要请求的消息数量，包含 system、旧摘要、历史记录及最终要求。 */
  input_message_count: number;
  /** 保守估算的输入 token 数。 */
  estimated_input_tokens: number;
  /** 实际模型窗口扣除输出及余量后的预算；窗口未知时为 null，不设置固定上限。 */
  input_budget: number | null;
  /** 本次摘要实际纳入的完整稳定单元数，包含用户消息、独立输入及完整 Step。 */
  unit_count: number;
  /** 从 1 开始的尝试序号，首次调用计入三次总预算。 */
  attempt: number;
  /** 本次请求起始源 Message 序号。 */
  from_message_sequence: number;
  /** 本次请求终止源 Message 序号。 */
  through_message_sequence: number;
  /** 本次请求终止 Part 序号。 */
  through_part_sequence: number;
  /** 失败时保留原始异常文本，避免把普通 HTTP 400 误判为超限。 */
  error?: string;
  /** 模型协议错误分类；Provider 未提供时保持缺省。 */
  error_code?: string;
  /** Provider 提供的原始请求标识，用于服务端定位；缺失时不伪造。 */
  provider_request_id?: string;
}

/** 按阶段区分规划跳过与真实的模型调用。 */
export type ContextCompactionDiagnostic = CompactionSkipped | CompactionAttempt;

/** 普通请求装配快照：历史与摘要必须由候选重新生成，不能复用旧请求消息。 */
export interface ContextRequestSnapshot {
  /** 冻结的基础系统消息、实际工具集合和生效窗口。 */
  base: Pick<import("./SessionExecution.js").SessionStepExecutionInput, "system" | "tools" | "context_window" | "model">;
  /** 当前请求附带的低权限参考内容，不写入派生历史。 */
  fragments: readonly import("@downcity/type").SessionHookContextBlock[];
  /** 当前 Session 允许读取的附件根目录。 */
  attachment_root?: string;
}

/** 每次推进的唯一终态。模型异常、取消与存储异常仍由调用栈传播，禁止伪装成跳过。 */
export type CompactResult =
  | {
      /** 已经提交派生边界，后续普通请求需要重新装配。 */
      status: "completed";
      /** 事务实际写入的 Checkpoint 身份。 */
      checkpoint_id: string;
      /** 压缩前完整普通请求的估算输入量。 */
      before: number;
      /** 按新 Checkpoint 重新装配后的估算输入量。 */
      after: number;
    }
  | {
      /** 规划阶段未找到可执行的压缩区间。 */
      status: "skipped";
      /** 未进入摘要阶段的稳定原因，供调用方处理而无需解析日志。 */
      reason: "model_unavailable" | "unknown_budget" | "no_stable_units" | "no_projectable_text"
        | "cooldown" | "fixed_over_limit" | "protected_tail_over_limit";
      /** 具体阻塞位置或预算信息，供用户可见的 Action 展示。 */
      detail: string;
    }
  | {
      /** 摘要已经生成，但完整请求没有通过发布校验。 */
      status: "failed";
      /** 区分无法发送、收益不足和超出正常压缩水位。 */
      reason: "candidate_over_budget" | "insufficient_savings" | "above_normal_limit";
      /** 候选的实际输入量、选区目标与发布上限。 */
      error: Error;
    };
