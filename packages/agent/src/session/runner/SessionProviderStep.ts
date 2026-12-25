/**
 * 单个模型步骤的请求、提交和手动恢复边界。
 *
 * 最终 ModelCall 只构建一次；自动与手动尝试共享同一语义输入。
 * 失败草稿从当前输出撤掉；完整响应落盘后才能执行工具，工具阶段异常不重试模型。
 */
import { start_public_answer, revoke_public_answer } from "../SessionPublicAnswer.js";
import { report_prompt_model_boundary } from "../SessionPromptTiming.js";
import { model_input_digest } from "./SessionModelInput.js";
import { provider_cache_diagnostic } from "@/session/context/measurement/CacheMetrics.js";
import type { RequestPrefixTracker } from "@/session/context/measurement/RequestPrefix.js";
import { estimate_request_sources } from "@/session/context/measurement/RequestMeasurement.js";
import { ModelContextAdvanced } from "./ContextRetry.js";
import type { Logger } from "@/utils/logger/Logger.js";
import { read_model_error, type ModelUsage } from "@downcity/type";
import { build_model_step_call } from "@/model/ModelStepCall.js";
import { execute_model_request } from "@/model/ModelRequestRunner.js";
import { run_model_step } from "@/model/ModelStepRunner.js";
import { ModelStreamFailure, is_manually_retryable_model_failure } from "@/model/ModelStreamFailure.js";
import { ModelResponseCommitFailure } from "@/model/ModelResponseCommitFailure.js";
import { finish_failed_session_operation } from "@/session/SessionFailure.js";
import { generate_id } from "@/utils/Id.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type { SessionStepExecutionInput } from "@/types/session/SessionExecution.js";
import type { SessionModelRetryControl } from "./SessionModelReplay.js";

/** 运行一个冻结输入的模型步骤；恢复不重新调用输入装配器。 */
export async function execute_session_provider_step(input: {
  /** 失败步骤保留成功正文和预算，不持有运行资源。 */
  checkpoint: import("@/types/session/SessionModelInput.js").SessionStepCheckpoint;
  /** 上限收尾的空响应由执行器按上限失败处理，不扩展模型恢复循环。 */
  allow_empty_response?: boolean;
  /** 本次 Turn 上下文，持有输出、审批和停止信号。 */
  turn_context: SessionTurnContext;
  /** 已确定的模型、消息、系统指令和工具绑定。 */
  step_input: SessionStepExecutionInput;
  /** Session 所有的闲置请求缓存；自定义执行器可以省略。 */
  retry_control?: SessionModelRetryControl;
  /** 完整响应提交后发布本次实际输入；不等待工具完成，也不从估算回填。 */
  record_context_usage?: () => Promise<void>;
  /** 请求阶段诊断，保持原执行器日志能力。 */
  logger?: Logger;
  /** 会话内跨 Turn 共享的前缀观测计数器。 */
  prefix_tracker?: RequestPrefixTracker;
  /** 识别上下文超限，避免套用普通自动请求重试。 */
  is_context_limit: (error: unknown) => boolean;
  /** 共用 Turn 的有界上下文推进；无法推进时失败结束。 */
  advance_context?: (error: unknown) => Promise<boolean>;
}): ReturnType<typeof run_model_step> {
  const { turn_context, step_input } = input;
  const signal = turn_context.lifecycle.abort_signal;
  signal.throwIfAborted();
  const output = turn_context.output.assistant;
  // 复制协议数据，Provider 或 UI 不得修改下一尝试的请求。
  const call = structuredClone(step_input.call ?? build_model_step_call(step_input.system, step_input.messages, step_input.tools));
  if (step_input.call && model_input_digest(call.tools) !== model_input_digest(build_model_step_call([], [], step_input.tools).tools)) {
    throw new Error("Original tool definitions changed");
  }
  // 与最终语义请求一起冻结；自动重试只更换 attempt_id，不读取尚未发送的新输入。
  const source_estimate = estimate_request_sources(call);
  const step_id = step_input.retry_step_id ?? generate_id();
  // 在请求前冻结模型身份和容量，后续改模或压缩不得将旧 usage 配上新容量。
  const model_id = step_input.model.id;
  const model_name = step_input.model.name?.trim() || undefined;
  const window = step_input.context_window ?? step_input.model.context_window;
  const context_window = Number.isSafeInteger(window) && Number(window) > 0 ? Number(window) : null;
  const prepared = await input.retry_control?.prepare_input(call, step_input.validate_retry);
  if (step_input.call) {
    await step_input.validate_replay?.();
    if (prepared && !prepared.current()) throw new Error("Session input changed");
  }
  signal.throwIfAborted();
  try {
    return await execute_model_request({
      request_kind: "turn", abort_signal: signal,
      should_retry: error => !input.is_context_limit(error),
      on_failure: async notice => {
        turn_context.output.report_model_request_failure(notice);
      },
      execute_attempt: async model_signal => {
        const attempt_id = generate_id();
        let response_committed = false;
        // 每个尝试独立接收协议校验后的 usage，失败尝试不能泄漏到下一次重试。
        let actual_usage: ModelUsage | undefined;
        let measured_at = 0;
        let prefix: ReturnType<RequestPrefixTracker["observe"]> | undefined;
        await output?.begin_step(step_id);
        try {
          const observe = start_public_answer(turn_context);
          const result = await run_model_step({
            ...step_input, allow_empty_response: input.allow_empty_response, call: structuredClone(call), abort_signal: signal, model_abort_signal: model_signal,
            ...(output ? { assistant_output: output } : {}),
            on_diagnostic: diagnostic => {
              if (diagnostic.phase === "request_start") {
                report_prompt_model_boundary(turn_context, "request_start");
                prefix = input.prefix_tracker?.observe(step_input, call);
              }
              const terminal = diagnostic.phase === "stream_end" || diagnostic.phase === "request_failed";
              return input.logger?.log("info", `[agent] model_request.${diagnostic.phase}`, {
                session_id: turn_context.session.session_id, turn_id: turn_context.session.turn_id,
                invocation_id: attempt_id, model_id: step_input.model.id, ...diagnostic,
                ...(terminal || diagnostic.phase === "request_start" ? prefix : {}),
                ...(terminal ? provider_cache_diagnostic(actual_usage) : {}),
              });
            },
            on_event: event => {
              observe?.(event);
              if (event.type === "text_delta" && event.delta.length) report_prompt_model_boundary(turn_context, "first_text");
              if (event.type === "model_usage") { actual_usage = { ...event.usage }; measured_at = Date.now(); }
            },
            response_context_usage: () => {
              if (!actual_usage || typeof actual_usage.input_tokens !== "number" || !Number.isSafeInteger(actual_usage.input_tokens) || actual_usage.input_tokens < 0) return;
              return { source: "provider_usage", measured_at, source_estimate: { ...source_estimate },
                turn_id: turn_context.session.turn_id, step_id, request_id: attempt_id,
                model_id, ...(model_name ? { model_name } : {}), context_window, input_tokens: actual_usage.input_tokens,
                ...(Number.isSafeInteger(actual_usage.cached_input_tokens) && actual_usage.cached_input_tokens! >= 0
                  && actual_usage.cached_input_tokens! <= actual_usage.input_tokens
                  ? { cached_input_tokens: actual_usage.cached_input_tokens } : {}),
                ...(typeof actual_usage.output_tokens === "number" && Number.isSafeInteger(actual_usage.output_tokens) && actual_usage.output_tokens >= 0
                  ? { output_tokens: actual_usage.output_tokens } : {}),
              };
            },
            on_response_committed: async () => {
              response_committed = true;
              if (prefix) input.prefix_tracker?.commit(actual_usage);
              await input.record_context_usage?.();
            },
          });
          return result;
        } catch (error) {
          revoke_public_answer(turn_context);
          // 提交结果未知先回滚到权威快照，保留可能已经落盘的成功响应，禁止再生成。
          if (error instanceof ModelResponseCommitFailure || !response_committed) {
            await finish_failed_session_operation("abort_step", error, () => output?.abort_step());
          }
          // 工具执行或保存异常绝不被包装成模型失败。
          throw error;
        }
      },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    if (!(error instanceof ModelStreamFailure)) throw error;
    if (!output?.show_model_error || !input.retry_control) throw error;
    if (input.is_context_limit(error)) {
      const advanced = await finish_failed_session_operation("advance_context", error,
        () => input.advance_context?.(error));
      if (advanced) throw new ModelContextAdvanced();
    }
    const model_error = read_model_error(error)!;
    if (!is_manually_retryable_model_failure(model_error)) throw error;
    const error_part_id = `error:${generate_id()}`;
    const anchor = output.reply_message_id;
    if (anchor) input.retry_control.begin({ message_id: anchor, error_part_id });
    const binding = await finish_failed_session_operation("show_model_error", error,
      () => output.show_model_error!(error_part_id, model_error));
    if (prepared?.current() && step_input.rebind_retry && !signal.aborted) {
      input.retry_control.capture({ binding, call, validate: prepared.validate,
        turn_id: turn_context.session.turn_id, step_id, checkpoint: structuredClone(input.checkpoint),
        bind: replay_step_binding(step_input.rebind_retry, call.tools?.map(tool => tool.name) ?? [], step_input.finalization),
      });
    } else {
      input.retry_control.notify_input(signal.aborted ? "stopped" : prepared?.reason() ?? "unavailable");
    }
    throw error;
  }
}

/** 只捕获工具名字和无 Turn 的工厂；工具裁剪与收尾约束同样属于原请求。 */
function replay_step_binding(bind: NonNullable<SessionStepExecutionInput["rebind_retry"]>, names: readonly string[], finalization?: boolean): NonNullable<SessionStepExecutionInput["rebind_retry"]> {
  return async context => {
    const next = await bind(context);
    return { ...next, finalization, tools: Object.fromEntries(Object.entries(next.tools).filter(([name]) => names.includes(name))) };
  };
}
