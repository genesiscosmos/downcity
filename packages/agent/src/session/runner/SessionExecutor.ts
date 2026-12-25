/**
 * SessionExecutor：核心模型请求与 tool-loop 执行器。
 *
 * 关键点（中文）
 * - 只回答「发请求」与「是否继续」：step 循环、原请求恢复、撞顶收尾与最终汇总。
 * - 每个 Provider Step 的输入通过 `resolve_step_input` 回调取得，因此执行器不依赖
 *   Composer 或存储，可以被独立构造与验证。
 * - 不持有历史副本，也不修改 canonical Message。
 */

import type { SessionStepCheckpoint } from "@/types/session/SessionModelInput.js";
import type { BoundAgentTool } from "@/types/tool/BoundAgentTool.js";
import { provider_cache_ratio } from "@/session/context/measurement/CacheMetrics.js";
import { RequestPrefixTracker } from "@/session/context/measurement/RequestPrefix.js";
import { execute_session_provider_step } from "./SessionProviderStep.js";
import { SessionFailure } from "@/session/SessionFailure.js";
import { safe_error_diagnostic } from "@/utils/logger/SafeErrorDiagnostic.js";
import type { SessionModelRetryControl } from "./SessionModelReplay.js";
import { context_budget, fit_request } from "@/session/context/ContextBudget.js";
import { log_assistant_message_now } from "@/model/messages/SessionMessageLog.js";
import {
  MAX_TOOL_LOOP_STEPS,
  TOOL_LOOP_MAX_STEPS_ERROR_CODE,
  build_max_steps_error_text,
  build_max_steps_finalization_nudge,
} from "@/session/runner/ToolLoopLimits.js";
import {
  detect_incomplete_response,
  extract_assistant_text,
  merge_assistant_parts,
  summarize_assistant_parts_for_debug,
  summarize_step_for_debug,
  to_inline_preview,
} from "@/session/runner/AssistantParts.js";
import {
  decide_tool_loop,
  should_continue_after_tail_merge,
} from "@/session/runner/ToolLoopDecision.js";
import {
  resolve_model_error,
} from "@/session/runner/ModelFailure.js";
import {
  type ModelStepResult,
} from "@/model/ModelStepRunner.js";
import { response_pressure, resolve_usage_ratio } from "@/session/context/ContextPolicy.js";
import type {
  SessionContextAdvanceTrigger,
} from "@/types/session/SessionComposer.js";
import { ContextRetry, ModelContextAdvanced } from "@/session/runner/ContextRetry.js";
import type { Logger } from "@/utils/logger/Logger.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type {
  SessionStepExecutionInput,
  SessionTurnExecutionResult,
} from "@/types/session/SessionExecution.js";
import type { SessionAgentMessagePart } from "@downcity/type";
import { SESSION_APPROVAL_RESPONSE_SCHEMA } from "@downcity/type";
import { create_session_agent_content_part } from "@/session/messages/SessionAgentContent.js";
import { generate_id } from "@/utils/Id.js";
import { TURN_STOPPED_MESSAGE } from "@/session/loop/SessionTurnCompletion.js";

/** 已经停止的 Turn 不再产出模型请求。 */
export interface SessionExecutorOptions {
  /** 当前 Session 稳定标识。 */
  session_id: string;

  /**
   * 当前 session 统一日志器。
   */
  logger: Logger;

  /** Session 拥有的模型失败控制边界。 */
  retry_control?: SessionModelRetryControl;

  /** 发布最近一次请求的 Provider 实际输入用量；不累计跨请求计费。 */
  record_context_usage?: () => Promise<void>;

  /** 判断模型调用错误是否属于 Provider 上下文超限。 */
  is_context_limit: (error: unknown) => boolean;

  /**
   * Provider 上下文超限时推进派生上下文。
   *
   * 关键点（中文）：返回 true 表示已有效推进，可以重试整轮。
   */
  advance_context: (
    trigger: SessionContextAdvanceTrigger,
    turn: SessionTurnContext,
  ) => Promise<boolean>;
}

/**
 * 一次 Turn 执行输入。
 */
export interface SessionExecutorInput {
  /**
   * 当前显式运行上下文。
   */
  turn_context: SessionTurnContext;

  /** 执行器退出后同轮又有新输入，只继承上下文维护信号，不复用上段输出。 */
  continuation?: Pick<SessionTurnExecutionResult, "compact_required" | "compact_handled">;

  /** 新执行的第一步使用原失败请求，后续步骤正常装配。 */
  initial_step?: SessionStepExecutionInput;

  /** 同一 Turn 的成功步骤、正文与预算检查点。 */
  checkpoint?: SessionStepCheckpoint;

  /**
   * 在统一输入队列提交后按当前推进次数解析本 Step 输入。
   */
  resolve_step_input: (
    advance_count: number,
  ) => Promise<SessionStepExecutionInput>;
}

/**
 * SessionLoop 依赖的执行器端口。
 *
 * 关键点（中文）：`SessionLoop` 只要求「能执行一轮并报告是否正在执行」；默认实现是
 * `SessionExecutor`，测试或自定义运行时可注入等价实现。
 */
export interface SessionExecutorPort {
  /** 执行一轮已经由调用方创建上下文的 Turn。 */
  execute(input: SessionExecutorInput): Promise<SessionTurnExecutionResult>;
}

/** 核心模型请求与 tool-loop 执行器。 */
export class SessionExecutor implements SessionExecutorPort {
  private readonly advance_context: SessionExecutorOptions["advance_context"];
  private readonly prefix_tracker = new RequestPrefixTracker();
  private readonly session_id: string;
  private readonly logger: Logger;
  private readonly is_context_limit: SessionExecutorOptions["is_context_limit"];
  /** 单次执行防重入锁，退出执行后立即释放。 */
  private entered = false;
  private readonly retry_control?: SessionModelRetryControl;
  private readonly record_context_usage?: SessionExecutorOptions["record_context_usage"];

  constructor(options: SessionExecutorOptions) {
    this.retry_control = options.retry_control;
    this.record_context_usage = options.record_context_usage;
    this.session_id = String(options.session_id || "").trim();
    this.logger = options.logger;
    this.is_context_limit = options.is_context_limit;
    this.advance_context = options.advance_context;
    if (!this.session_id) {
      throw new Error("SessionExecutor requires a non-empty session_id");
    }

  }

  /**
   * 执行一次已装配完成的模型/tool-loop 运行。
   *
   * 关键点（中文）
   * - 同一个 Session 只允许一个活跃执行，避免 step 回调与运行态互相污染。
   * - Provider 拒绝上下文超限时，先推进派生上下文再重试整轮。
   */
  async execute(input: SessionExecutorInput): Promise<SessionTurnExecutionResult> {
    if (this.entered) {
      throw new Error("SessionExecutor.execute does not support concurrent execution");
    }
    this.entered = true;
    let initial_step = input.initial_step;
    const checkpoint: SessionStepCheckpoint = input.checkpoint ?? { step_count: 0, tool_call_count: 0,
      tool_result_count: 0, assistant_parts: [], advance_count: 0,
      pressure: !input.continuation ? "initial" : input.continuation.compact_handled ? "handled"
        : input.continuation.compact_required ? "pending" : "normal" };
    try {
      const context_retry = new ContextRetry({
        session_id: this.session_id,
        advance_context: async error => this.is_context_limit(error)
          && await this.advance_for_request("provider_context_limit", input.turn_context, checkpoint),
        logger: this.logger,
      });
      const result = await context_retry.execute_with_retry({
        signal: input.turn_context.lifecycle.abort_signal, checkpoint,
        execute_turn: async (advance_count, advance_context) =>
          await this.run_tool_loop({
            advance_context: this.retry_control ? advance_context : undefined,
            turn_context: input.turn_context,
            resolve_step_input: async () => await input.resolve_step_input(advance_count),
            checkpoint, has_initial_step: () => initial_step !== undefined,
            take_initial_step: () => { const step = initial_step; initial_step = undefined; return step; },
          }),
      });
      if (checkpoint.pressure === "handled") result.compact_handled = true;
      return result;
    } finally {
      this.entered = false;
    }
  }

  /** 强制推进已消费当前压力；硬预算恢复不受主动维护状态限制。 */
  private async advance_for_request(
    trigger: "provider_context_limit" | "request_budget",
    turn: SessionTurnContext,
    checkpoint: SessionStepCheckpoint,
  ): Promise<boolean> {
    try {
      const advanced = await this.advance_context(trigger, turn);
      if (advanced) checkpoint.pressure = "handled";
      return advanced;
    } catch (error) {
      // 摘要自身被拒绝不代表本次普通请求已发出，不能再套一层 Provider 超限恢复。
      if (trigger === "request_budget" && this.is_context_limit(error)) {
        throw new Error("Context compaction request exceeded the provider input limit", { cause: error });
      }
      throw error;
    }
  }

  /**
   * 已完成上一步并提交输入队列后，先检查硬预算，再合并上一步 usage 与新工具结果的压力。
   * 只在明确存在下一步时主动维护。成功后从新边界重建请求，不重复执行工具或占用超限重试次数。
   */
  private async prepare_step(
    turn: SessionTurnContext,
    checkpoint: SessionStepCheckpoint,
    resolve: () => Promise<SessionStepExecutionInput>,
  ): Promise<SessionStepExecutionInput> {
    const signal = turn.lifecycle.abort_signal;
    const fit = () => fit_request({
      resolve, signal, prefix_tracker: this.prefix_tracker, pressure_state: checkpoint.pressure,
      advance: () => this.advance_for_request("request_budget", turn, checkpoint),
      report: diagnostic => this.logger.log("info", "[agent] context.request_budget", {
        session_id: this.session_id, ...diagnostic,
      }),
    });
    const { step, decision } = await fit();
    if (decision !== "usage_pressure") return step;

    signal.throwIfAborted();
    checkpoint.pressure = "handled";
    let advanced = false;
    try {
      advanced = await this.advance_context("usage_pressure", turn);
    } catch (error) {
      // 普通请求已经通过预算检查，摘要服务失败不应中断工具链；取消仍须向上传播。
      signal.throwIfAborted();
      await this.logger.log("warn", "[agent] context.maintenance_failed", {
        session_id: this.session_id, turn_id: turn.session.turn_id, step_index: checkpoint.step_count,
        error: safe_error_diagnostic(error),
      }).catch(() => {});
    }
    signal.throwIfAborted();
    return advanced || turn.input.has_pending() ? (await fit()).step : step;
  }

  /** 运行模型与 tool-loop 主循环。 */
  private async run_tool_loop(input: {
    /** 原步骤进度和预算，仅纯数据。 */
    checkpoint: SessionStepCheckpoint;
    /** 上限收尾恢复时也允许消费原失败输入。 */
    has_initial_step: () => boolean;
    /** 只消费一次的新执行首步输入。 */
    take_initial_step: () => SessionStepExecutionInput | undefined;
    /** 尝试共用 Turn 的有界上下文推进预算。 */
    advance_context?: (error: unknown) => Promise<boolean>;
    /** 当前显式运行上下文。 */
    turn_context: SessionTurnContext;
    /** 已绑定当前推进次数的 Step 输入解析器。 */
    resolve_step_input: () => Promise<SessionStepExecutionInput>;
  }): Promise<SessionTurnExecutionResult> {
    const start_time = Date.now();
    const session_id = this.session_id;
    let last_observed_stream_error: unknown = undefined;
    const checkpoint = input.checkpoint;
    // 关键点（中文）：输入准备失败时 step_count 尚未递增，单独保留当前步骤关联。
    let step_index = checkpoint.step_count;

    try {
      const on_step_finish = async (
        step_result: ModelStepResult,
      ): Promise<void> => {
        checkpoint.step_count += 1;
        const summary = summarize_step_for_debug(step_result);
        checkpoint.tool_call_count +=
          typeof summary.toolCallCount === "number" ? summary.toolCallCount : 0;
        checkpoint.tool_result_count +=
          typeof summary.toolResultCount === "number"
            ? summary.toolResultCount
            : 0;
        await this.logger.log("info", "[agent] step.finish", {
          session_id: session_id,
          step_index: checkpoint.step_count,
          ...summary,
        });
      };

      while (input.has_initial_step() || checkpoint.step_count < MAX_TOOL_LOOP_STEPS) {
        // 关键点（中文）：steer 与 command 在同一个 Session step 检查点执行。
        // 当前流与 tool callback 保持原执行视图，下一 step 再统一读取 effective 配置。
        step_index = checkpoint.step_count + 1;
        const input_started_at = Date.now();
        await this.logger.log("info", "[agent] step.input_start", {
          session_id,
          turn_id: input.turn_context.session.turn_id,
          step_index: checkpoint.step_count + 1,
        });
        if (!input.has_initial_step()) await input.turn_context.input.checkpoint();
        const step_input = input.take_initial_step() ?? await this.prepare_step(
          input.turn_context, checkpoint, input.resolve_step_input,
        );
        await this.logger.log("info", "[agent] step.input_ready", {
          session_id,
          turn_id: input.turn_context.session.turn_id,
          step_index: checkpoint.step_count + 1,
          elapsed_ms: Date.now() - input_started_at,
          model_id: step_input.model.id,
          context_window: step_input.context_window ?? null,
          message_count: step_input.messages.length,
          tool_count: Object.keys(step_input.tools).length,
        });

        last_observed_stream_error = undefined;
        const step = await this.execute_provider_step({ turn_context: input.turn_context, checkpoint, step_input, on_step_finish, advance_context: input.advance_context });
        const step_assistant_parts = step.step_assistant_parts;
        const step_result = step.step_result;
        if (step_input.finalization) {
          const text = extract_assistant_text(merge_assistant_parts(checkpoint.assistant_parts, step_assistant_parts));
          return this.build_result({ success: !!extract_assistant_text(step_assistant_parts).trim(), text, compact_required: checkpoint.pressure === "pending",
            ...(!extract_assistant_text(step_assistant_parts).trim() ? { error: build_max_steps_error_text(MAX_TOOL_LOOP_STEPS), error_code: TOOL_LOOP_MAX_STEPS_ERROR_CODE } : {}),
          });
        }
        checkpoint.assistant_parts = merge_assistant_parts(
          checkpoint.assistant_parts,
          step_assistant_parts,
        );

        const incomplete_response = detect_incomplete_response({
          step_result,
          assistant_parts: step_assistant_parts,
        });
        const loop_decision = decide_tool_loop({
          hasIncompleteResponse: incomplete_response !== null,
          incompleteRecoveryCount: 0,
          maxIncompleteRecoveries: 0,
          toolCallCount: step_result.tool_calls.length,
        });

        await this.logger.log("info", "[agent] loop.decision", {
          session_id: session_id,
          step_index: checkpoint.step_count,
          continueForToolCalls: loop_decision.continueForToolCalls,
          continueForIncompleteRecovery:
            loop_decision.continueForIncompleteRecovery,
          decisionKind: loop_decision.kind,
          incompleteResponseReason: incomplete_response?.reason ?? null,
          toolCallCount: step_result.tool_calls.length,
          toolResultCount: step_result.tool_results.length,
          finishReason: step_result.finish_reason,
          textPreview: to_inline_preview(step_result.text),
        });

        if (incomplete_response) {
          await this.logger.log("error", "[agent] incomplete_response", {
            session_id: session_id,
            step_index: checkpoint.step_count,
            reason: incomplete_response.reason,
            ...incomplete_response.details,
          });
          throw new Error(
            `Agent received incomplete response (${incomplete_response.reason})`,
          );
        }

        if (loop_decision.continueForToolCalls) {
          continue;
        }

        // 关键点（中文）：stop 前做 tail merge，覆盖最后一个 step 后才入队的新 user 消息。
        const tail_merged_message_count = input.turn_context.input.has_pending()
          ? 1
          : 0;
        if (
          should_continue_after_tail_merge({
            mergedUserMessageCount: tail_merged_message_count,
          })
        ) {
          await this.logger.log("info", "[agent] loop.tail_merge_continue", {
            session_id: session_id,
            step_index: checkpoint.step_count,
            mergedUserMessageCount: tail_merged_message_count,
          });
          continue;
        }

        break;
      }

      // 关键点（中文）：撞顶不再静默成功收口——先强制收尾一次，再决定成功或明确失败。
      let max_steps_reached = false;
      let finalization_produced_text = false;
      if (checkpoint.step_count >= MAX_TOOL_LOOP_STEPS) {
        max_steps_reached = true;
        await this.logger.log("warn", "[agent] loop.max_steps_reached", {
          session_id: session_id,
          stepCount: checkpoint.step_count,
          maxSteps: MAX_TOOL_LOOP_STEPS,
          totalToolCallCount: checkpoint.tool_call_count,
          totalToolResultCount: checkpoint.tool_result_count,
        });
        const finalization = await this.execute_max_steps_finalization({
          turn_context: input.turn_context, checkpoint,
          resolve_step_input: input.resolve_step_input,
          advance_context: input.advance_context,
          on_step_finish,
        });
        checkpoint.assistant_parts = merge_assistant_parts(
          checkpoint.assistant_parts,
          finalization.assistant_parts,
        );
        finalization_produced_text = finalization.produced_text;
      }

      // 撞顶且收尾失败时不伪造兜底正文，改由 Session 层写入 canonical Error Part。
      const final_parts = checkpoint.assistant_parts.length > 0
        ? checkpoint.assistant_parts
        : max_steps_reached
          ? []
          : build_fallback_assistant_parts("Execution completed");

      await this.logger.log("info", "[agent] final.message", {
        session_id: session_id,
        ...summarize_assistant_parts_for_debug(final_parts),
      });
      await log_assistant_message_now(this.logger, final_parts);

      if (max_steps_reached && !finalization_produced_text) {
        await this.logger.log("error", "[agent] loop.max_steps_exhausted", {
          session_id: session_id,
          stepCount: checkpoint.step_count,
          maxSteps: MAX_TOOL_LOOP_STEPS,
          totalToolCallCount: checkpoint.tool_call_count,
          totalToolResultCount: checkpoint.tool_result_count,
        });
        return this.build_result({
          success: false,
          text: extract_assistant_text(final_parts),
          error: build_max_steps_error_text(MAX_TOOL_LOOP_STEPS),
          error_code: TOOL_LOOP_MAX_STEPS_ERROR_CODE,
          compact_required: checkpoint.pressure === "pending",
        });
      }

      const duration = Date.now() - start_time;
      await this.logger.log("info", "[agent] finish", {
        session_id: session_id,
        duration,
        stepCount: checkpoint.step_count,
        totalToolCallCount: checkpoint.tool_call_count,
        totalToolResultCount: checkpoint.tool_result_count,
      });

      return this.build_result({
        success: true,
        text: extract_assistant_text(final_parts),
        compact_required: checkpoint.pressure === "pending",
      });
    } catch (error) {
      if (error instanceof SessionFailure) {
        await this.logger.log("error", "SessionExecutor execution failed", {
          session_id, turn_id: input.turn_context.session.turn_id, step_index,
          exception: safe_error_diagnostic(error),
        }).catch(() => {});
        throw error;
      }
      if (input.turn_context.lifecycle.abort_signal.aborted) {
        const error_text = TURN_STOPPED_MESSAGE;
        await this.logger.log("info", "[agent] stopped", {
          session_id: session_id,
        });
        return this.build_result({
          success: false,
          text: extract_assistant_text(checkpoint.assistant_parts),
          error: error_text,
          compact_required: checkpoint.pressure === "pending",
        });
      }

      if (error instanceof ModelContextAdvanced || this.is_context_limit(error)) {
        throw error;
      }

      const error_text = resolve_model_error({
        error,
        streamError: last_observed_stream_error,
      });

      await this.logger.log("error", "SessionExecutor execution failed", {
        session_id,
        turn_id: input.turn_context.session.turn_id,
        step_index,
        error: error_text,
        exception: safe_error_diagnostic(error),
      }).catch(() => {});

      return this.build_result({
        success: false,
        text: extract_assistant_text(checkpoint.assistant_parts),
        error: error_text,
        failure: error,
        compact_required: checkpoint.pressure === "pending",
      });
    }
  }

  /**
   * 构造 Turn 执行结果。
   *
   * 关键点（中文）：`compact_required` 是「本轮结束后是否需要在 Turn 收口后推进上下文」，
   * 只在真正需要时为 true，避免上层产生空操作。
   */
  private build_result(input: {
    /** 本轮执行是否成功。 */
    success: boolean;
    /** 本轮最终用户可见文本。 */
    text: string;
    /** 失败时的错误信息。 */
    error?: string;
    /** 失败时的稳定错误码。 */
    error_code?: string;
    /** 仅供后续收尾保留异常链，不进入公开结果。 */
    failure?: unknown;
    /** 本轮结束后是否需要推进上下文。 */
    compact_required: boolean;
  }): SessionTurnExecutionResult {
    return {
      success: input.success,
      text: input.text,
      ...(input.failure !== undefined ? { failure: input.failure } : {}),
      ...(input.error ? { error: input.error } : {}),
      ...(input.error_code ? { error_code: input.error_code } : {}),
      ...(input.compact_required ? { compact_required: true } : {}),
    };
  }

  /**
   * 执行一次 Provider Step，并把 canonical 输出写回 Session。
   *
   * 关键点（中文）
   * - 正常 tool-loop 与撞顶收尾共用这一条 Step 路径，落盘顺序完全一致。
   * - 只负责单个 Step；循环决策、计数器与最终 Parts 合并仍由调用方拥有。
   */
  private async execute_provider_step(input: {
    /** 当前显式运行上下文。 */
    turn_context: SessionTurnContext;
    /** 同一 Turn 的纯数据检查点。 */
    checkpoint: SessionStepCheckpoint;
    /** 当前 Step 已装配完成的模型输入。 */
    step_input: SessionStepExecutionInput;
    /** 有界上下文推进能力，耗尽后正常失败结束。 */
    advance_context?: (error: unknown) => Promise<boolean>;
    /** 覆盖本 Step 的工具集合；撞顶收尾时传空表以禁止继续调用工具。 */
    tools_override?: Record<string, BoundAgentTool>;
    /** 合并本 Step 的计数与诊断日志。 */
    on_step_finish: (step_result: ModelStepResult) => Promise<void>;
  }): Promise<{
    /** 本 Step 的稳定运行结果。 */
    step_result: ModelStepResult;
    /** 本 Step 合并 Action 内容后的 canonical Assistant Parts。 */
    step_assistant_parts: SessionAgentMessagePart[];
  }> {
    const turn_context = input.turn_context;
    const step_input = input.tools_override ? { ...input.step_input, finalization: true, tools: input.tools_override } : input.step_input;
    const result = await execute_session_provider_step({
      prefix_tracker: this.prefix_tracker,
      allow_empty_response: input.tools_override !== undefined || input.step_input.finalization,
      turn_context, checkpoint: input.checkpoint, step_input,
      retry_control: this.retry_control, is_context_limit: this.is_context_limit, logger: this.logger,
      record_context_usage: this.record_context_usage,
      advance_context: input.advance_context,
    });

    let step_assistant_parts = result.assistant_parts;
    await input.on_step_finish(result.step_result);
    // 正常步骤与无工具收尾共用压力判断。估算只用于安排维护，不替代 Provider usage。
    const context_window = step_input.context_window ?? step_input.model.context_window;
    const usage = result.step_result.usage;
    const usage_ratio = resolve_usage_ratio(usage, context_window);
    const estimated_ratio = step_input.estimated_window_ratio ?? null;
    const input_budget = step_input.input_budget ?? context_budget(context_window, step_input.call?.max_output_tokens).input_budget;
    const pressure = response_pressure(usage, input_budget, step_input.estimated_input_budget_ratio);
    if (pressure.pending) {
      if (input.checkpoint.pressure !== "handled") input.checkpoint.pressure = "pending";
    } else if (usage_ratio !== null || estimated_ratio !== null || input.checkpoint.pressure === "initial") {
      input.checkpoint.pressure = "normal";
    }
    if (usage_ratio !== null || estimated_ratio !== null) {
      await this.logger.log("info", "[agent] context.usage", {
        session_id: this.session_id, step_index: input.checkpoint.step_count,
        usageRatio: usage_ratio, estimated_window_ratio: estimated_ratio,
        input_budget, pressure_ratio: pressure.pressure_ratio, pressure_source: pressure.pressure_source,
        cache_hit_ratio: provider_cache_ratio(usage),
        estimated_input_budget_ratio: step_input.estimated_input_budget_ratio ?? null,
        contextWindow: context_window,
        compactPending: input.checkpoint.pressure === "pending",
      });
    }
    for (const batch of turn_context.output.take_assistant_parts()) {
      const persisted_parts = batch.published_parts ?? (turn_context.output.assistant
        ? await turn_context.output.assistant.append_result_parts(batch.parts, batch.source_tool_call_id)
        : batch.parts.map((part, index) => create_session_agent_content_part(
            part, `${part.type}:${generate_id()}`, step_assistant_parts.length + index + 1,
            batch.source_tool_call_id,
          )));
      // Tool 完成时已发布的内容只参与结果合并，不能在 Step 收口时重复写入。
      step_assistant_parts = merge_assistant_parts(step_assistant_parts, persisted_parts);
    }
    return {
      step_result: result.step_result,
      step_assistant_parts,
    };
  }

  /**
   * 达到工具循环上限后，要求模型在禁用工具的前提下给出收尾结论。
   *
   * 关键点（中文）
   * - 收尾提示沿 FIFO 写入当前 Agent Message 的 input，Composer 从 canonical history 读取。
   * - 收尾 Step 仍走统一模型请求重试与上下文压缩恢复，真实 Provider 错误不会被吞掉。
   * - 只执行一次；收尾仍无正文时由调用方按明确失败收口。
   */
  private async execute_max_steps_finalization(input: {
    /** 当前显式运行上下文。 */
    turn_context: SessionTurnContext;
    /** 上限收尾同样保留原步骤进度。 */
    checkpoint: SessionStepCheckpoint;
    /** 收尾同样使用当前 Turn 的上下文推进预算。 */
    advance_context?: (error: unknown) => Promise<boolean>;
    /** 按当前 canonical history 重新装配收尾 Step 输入。 */
    resolve_step_input: () => Promise<SessionStepExecutionInput>;
    /** 合并收尾 Step 的计数与诊断日志。 */
    on_step_finish: (step_result: ModelStepResult) => Promise<void>;
  }): Promise<{
    /** 收尾 Step 产生的 canonical Assistant Parts。 */
    assistant_parts: SessionAgentMessagePart[];
    /** 收尾是否真正产出了用户可见正文。 */
    produced_text: boolean;
  }> {
    await input.turn_context.input.append_input({
      kind: "max_steps_finalization",
      content: [{ type: "text", text: build_max_steps_finalization_nudge(MAX_TOOL_LOOP_STEPS) }],
    });
    await input.turn_context.input.checkpoint();
    const step = await this.execute_provider_step({
      turn_context: input.turn_context,
      step_input: await this.prepare_step(input.turn_context, input.checkpoint,
        async () => ({ ...await input.resolve_step_input(), tools: {} })),
      tools_override: {}, checkpoint: input.checkpoint,
      advance_context: input.advance_context,
      on_step_finish: input.on_step_finish,
    });
    const produced_text =
      extract_assistant_text(step.step_assistant_parts).length > 0;
    await this.logger.log(
      produced_text ? "info" : "warn",
      "[agent] loop.max_steps_finalized",
      {
        session_id: this.session_id,
        maxSteps: MAX_TOOL_LOOP_STEPS,
        producedText: produced_text,
      },
    );
    return {
      assistant_parts: step.step_assistant_parts,
      produced_text,
    };
  }
}

/** 构造成功执行但缺少最终内容时使用的 canonical Assistant Parts。 */
function build_fallback_assistant_parts(
  text: string,
): SessionAgentMessagePart[] {
  return [{
    part_id: "fallback-text:1",
    sequence: 1,
    type: "text",
    text,
    state: "done",
  }];
}

/**
 * 识别 Provider 拒绝请求是出于模型上下文超限的默认谓词。
 *
 * 关键点（中文）：Provider 错误是否属于上下文超限只在这里识别一次，外层恢复策略
 * 只接收领域触发原因。
 */
export function is_provider_context_limit_error(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code === "context_length_exceeded";
  }
  const message = String(error ?? "").toLowerCase();
  return /context_length_exceeded|maximum context (?:length|window)|context window (?:exceeded|limit)|too many (?:input )?tokens/.test(message);
}
