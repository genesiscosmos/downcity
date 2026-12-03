/**
 * Executor 到 canonical Session Assistant Message 的输出端口。
 *
 * 该端口直接消费 Downcity Model Protocol 事件，不定义或转发 UI-shaped chunk。
 */

import type { ModelStreamEvent, SessionAgentContent, SessionAgentInputPart, SessionInputContent, SessionAgentMessagePart } from "@downcity/type";
import type { SessionToolExecutionResult, SessionToolInputReady } from "@/types/session/SessionTool.js";

/** Tool 结果产生的内容批次，收口时合并已发布事实而不重复追加。 */
export interface SessionAssistantResultBatch {
  /** 尚无 canonical 身份的输出内容。 */
  parts: readonly SessionAgentContent[];
  /** 当前执行绑定的来源 Tool Call。 */
  source_tool_call_id?: string;
  /** 已即时发布的 canonical Parts；缺省表示仍需在检查点写入。 */
  published_parts?: readonly SessionAgentMessagePart[];
}

/** Executor 写入当前 Turn Assistant Message 的稳定能力。 */
export interface SessionAssistantOutput {
  /** 当前已开始模型请求的连续回复；不由内容事件或 Input 创建推断。 */
  readonly reply_message_id?: string;
  /** 在请求模型前建立回复消息及独立 Step 作用域。 */
  begin_step(step_id?: string): Promise<void>;
  /** 直接写入单个标准模型流事件。 */
  write_model_event(event: ModelStreamEvent): Promise<void>;
  /** 在 Tool 审批或执行前提交完整输入。 */
  prepare_tool_input(input: SessionToolInputReady): Promise<void>;
  /** 写入 Tool 执行终态。 */
  write_tool_result(result: SessionToolExecutionResult): Promise<import("@downcity/type").SessionAgentToolPart | void>;
  /** 使用模型流聚合出的 canonical Parts 校验当前 Step。 */
  finish_step(parts: SessionAgentMessagePart[], context_usage?: Omit<import("@downcity/type").SessionContextUsage, "commit_order">): Promise<void>;
  /** 放弃当前未完成 Step 的临时作用域。 */
  abort_step(): Promise<void>;
  /** 写入当前普通错误，返回进程内恢复绑定。 */
  show_model_error?(part_id: string, error: import("@downcity/type").ModelError): Promise<import("@downcity/type").SessionModelRetryInput>;
  /** 真人 User steer 持久化后关闭当前连续 Assistant Message。 */
  close_current_message(): Promise<void>;
  /**
   * 幂等追加运行时输入，惰性建立当前 writer，保持连续 Assistant Message。
   * assert_receivable 必须在 Writer 串行写入点检查；已暂存的工具事实省略它，以便 stop 后保存。
   */
  append_input(input: SessionInputContent, assert_receivable?: () => void): Promise<SessionAgentInputPart>;
  /** 把 Action 产生的封闭内容追加到当前 Assistant Message。 */
  append_result_parts(parts: readonly SessionAgentContent[], source_tool_call_id?: string): Promise<SessionAgentMessagePart[]>;
  /** 在 Turn 收口产物之前追加用户可见的 canonical Error Part。 */
  append_error(input: {
    /** 错误影响范围。 */
    scope: "session" | "turn";
    /** 稳定错误码。 */
    code: string;
    /** 用户可见错误信息。 */
    message: string;
    /** 当前错误是否允许重试恢复。 */
    recoverable: boolean;
  }): Promise<void>;
  /** 按 Turn 最终结果收口 Assistant 输出。 */
  finish(input: {
    /** Assistant 最终状态。 */
    status: "completed" | "failed" | "stopped";
    /** 失败时写入 Assistant Message 的错误文本。 */
    error?: string;
  }): Promise<void>;
}
