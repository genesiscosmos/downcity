/**
 * Session Turn 结果收口。
 *
 * 本模块统一结果映射、Turn Mutation、committed Hook 与 Context 释放顺序。它不消费
 * Queue，也不持有 Active Turn 引用或 Handle；这些调度状态仍由 SessionLoop 收口。
 */

import { generate_id } from "@/utils/Id.js";
import { SessionFailure } from "@/session/SessionFailure.js";
import { safe_error_diagnostic } from "@/utils/logger/SafeErrorDiagnostic.js";
import type { JsonValue, SessionMessage } from "@downcity/type";
import type { AgentSessionTurnResult } from "@/types/sdk/AgentSessionTurn.js";
import type { SessionTurnExecutionResult } from "@/types/session/SessionExecution.js";
import type { ActiveSessionTurnState } from "@/types/session/SessionLoop.js";
import type { SessionTurnCompletionOptions } from "@/types/session/SessionTurnCompletion.js";
import type { SessionTurnCommittedHookValue } from "@downcity/type";
import { SESSION_HOOK_POINTS } from "@downcity/type";
import { prepare_session_completion } from "./SessionCompletionJournal.js";
import { run_effect_point } from "@/session/input/SessionHookRunner.js";

/**
 * Turn 被用户中止时的规范错误文本。
 *
 * 关键点（中文）：执行器产出该文本，Turn 收口处比对它未决定是否写入 Error Part，
 * 因此两侧必须引用同一个常量。
 */
export const TURN_STOPPED_MESSAGE = "Turn stopped";

/** 使用 Executor 结果完成当前 Turn。 */
export async function complete_session_turn(
  options: SessionTurnCompletionOptions,
  active_turn: ActiveSessionTurnState,
  result: SessionTurnExecutionResult,
): Promise<AgentSessionTurnResult> {
  // 写前提交是本轮结果的确认边界，之后到达的 stop 或清理故障不能改写它。
  const prepared = active_turn.prepared_completion ?? (active_turn.is_retry ? undefined
    : await options.completions?.read(options.session_id, active_turn.turn_id));
  const outcome = prepared?.result ?? result;
  const stopped = prepared ? prepared.status === "stopped"
    : active_turn.turn_context?.lifecycle.abort_signal.aborted === true;
  const final_result: AgentSessionTurnResult = {
    turn_id: active_turn.turn_id,
    text: outcome.text,
    success: stopped ? false : outcome.success,
    ...(stopped
      ? { error: options.stopped_message }
      : outcome.error ? { error: outcome.error } : {}),
  };
  active_turn.result = final_result;

  await notify_turn_committed(
    options,
    active_turn,
    stopped ? "stopped" : final_result.success ? "completed" : "failed",
  );
  await dispose_turn_context(options, active_turn);
  return final_result;
}

/** 使用稳定失败结果结束当前 Turn。 */
export async function fail_session_turn(
  options: SessionTurnCompletionOptions,
  active_turn: ActiveSessionTurnState,
  error: unknown,
): Promise<AgentSessionTurnResult> {
  if (active_turn.result) return active_turn.result;
  const stopped = active_turn.turn_context?.lifecycle.abort_signal.aborted === true;
  const message = stopped
    ? options.stopped_message
    : error instanceof Error ? error.message : String(error);
  const final_result: AgentSessionTurnResult = {
    turn_id: active_turn.turn_id,
    text: "",
    success: false,
    error: message,
  };
  await prepare_session_completion(options, active_turn, final_result);
  active_turn.result = final_result;
  if (message !== options.stopped_message
    && !(await options.messages.read_latest_agent_message(active_turn.turn_id))?.current_error) {
    try {
      await options.messages.append_error_part({
        scope: "turn",
        turn_id: active_turn.turn_id,
        code: "turn_execution_failed",
        message,
        recoverable: true,
      });
    } catch (failure) {
      // Error Part 是兜底展示；保留双重失败诊断，不改变已提交的失败结果。
      await log_turn_warning(options, active_turn, "error presentation failed", new SessionFailure("show_model_error", error, failure));
    }
  }
  // 检查点或后台等待期间抛出的错误也必须关闭原 Writer，不能只发布 Turn 终态。
  // 完成日志已经提交；消息收口失败向宿主传播，后续按该权威结果恢复。
  await active_turn.turn_context?.output.assistant?.finish({
    status: stopped ? "stopped" : "failed",
    error: message,
  });

  await notify_turn_committed(options, active_turn, stopped ? "stopped" : "failed");
  await dispose_turn_context(options, active_turn);
  return final_result;
}

/** 运行资源释放后兑现本次调用，并在已登记的占用释放处理器结束后发布同源终态。 */
export async function settle_session_turn(options: SessionTurnCompletionOptions, active: ActiveSessionTurnState): Promise<void> {
  if (!active.result) return;
  active.settle_after_release = false;
  active.deferred_finished.resolve(active.result);
  await active.deferred_finished.promise;
  const result = active.result;
  options.events.publish({ mutation_id: generate_id(), variant: "turn", type: "finish",
    session_id: options.session_id, turn_id: active.turn_id,
    status: active.prepared_completion?.status ?? (result.success ? "completed" : "failed"),
    created_at: Date.now(), text: result.text, ...(result.error ? { error: result.error } : {}) });
}

/** 在释放当前 Hook lease 前触发 Turn committed effect。 */
async function notify_turn_committed(
  options: SessionTurnCompletionOptions,
  active_turn: ActiveSessionTurnState,
  status: SessionTurnCommittedHookValue["status"],
): Promise<void> {
  if (active_turn.is_retry) return;
  const hooks = options.get_hooks();
  try {
    const messages = (await options.messages.list_history_messages())
      .filter((message) => message.turn_id === active_turn.turn_id)
      .map((message) => structuredClone(message));
    const value: SessionTurnCommittedHookValue = {
      completion_id: `completion:${options.session_id}:${active_turn.turn_id}`,
      ...(active_turn.prepared_completion?.finished_at === undefined ? {} : { finished_at: active_turn.prepared_completion.finished_at }),

      result: {
        text: active_turn.result?.text ?? "",
        success: active_turn.result?.success === true,
        ...(active_turn.result?.error ? { error: active_turn.result.error } : {}),
      },
      session_id: options.session_id,
      turn_id: active_turn.turn_id,
      status,
      messages: messages as SessionMessage[],
    };
    const context = options.create_call_context({
      turn_id: active_turn.turn_id,
      abort_signal: active_turn.turn_context?.lifecycle.abort_signal
        ?? new AbortController().signal,
    });
    await run_effect_point({
      hooks,
      point_name: SESSION_HOOK_POINTS.turn_committed,
      value: value as unknown as JsonValue,
      context,
      on_error: async (point_name, error) =>
        await log_turn_warning(options, active_turn, "session power effect failed", error, {
          point_name,
        }),
    });
  } catch (error) {
    await log_turn_warning(options, active_turn, "session power effect failed", error, {
      point_name: SESSION_HOOK_POINTS.turn_committed,
    });
  }
}

/** 尽力释放当前 Turn 唯一拥有的 Context。 */
async function dispose_turn_context(
  options: SessionTurnCompletionOptions,
  active_turn: ActiveSessionTurnState,
): Promise<void> {
  try {
    await active_turn.turn_context?.lifecycle.dispose();
  } catch (error) {
    await log_turn_warning(options, active_turn, "turn context disposal failed", error);
  }
}

/** Turn 已经确定结果后使用的 best-effort 日志入口。 */
async function log_turn_warning(
  options: SessionTurnCompletionOptions,
  active_turn: ActiveSessionTurnState,
  message: string,
  error: unknown,
  detail: Record<string, string> = {},
): Promise<void> {
  try {
    await options.logger.log("warn", `[agent] ${message}`, {
      session_id: options.session_id,
      turn_id: active_turn.turn_id,
      ...detail,
      exception: safe_error_diagnostic(error),
    });
  } catch {
    // Turn 结果已经确定，日志失败不能阻止 Handle 收口。
  }
}
