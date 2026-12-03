/**
 * SessionLoop 的统一执行阶段投影。
 *
 * 快照、Mutation 与临时副作用同源；活栈保护与当前活动分别读取。
 * 通知只供实时副作用使用，不进入完成日志，也不重放。失败隔离不改变执行结果。
 */
import { generate_id } from "@/utils/Id.js";
import { SESSION_HOOK_POINTS, type SessionExecutionStateHookValue, type JsonValue } from "@downcity/type";
import type { SessionContextUsageState, SessionRuntimeSnapshot } from "@downcity/type";
import type { SessionExecutionStateOptions } from "@/types/session/SessionExecutionState.js";
import { run_effect_point } from "@/session/input/SessionHookRunner.js";

/** 不拥有 Turn；从 Loop 的当前执行事实统一派生所有外部活动。 */
export class SessionExecutionState {
  /** 数据库用量投影，独立于运行实例及当前 Turn。 */
  private context_usage_state?: SessionContextUsageState;
  private last_snapshot = "";
  private last_value = "";
  private revision = 0;
  private readonly instance_id = generate_id();
  private last_effect = "";
  private effect_context?: ReturnType<SessionExecutionStateOptions["context"]>;
  private effect_chain: Promise<void> = Promise.resolve();

  constructor(private readonly options: SessionExecutionStateOptions) {}

  /** 只读取当前所有者事实；保留恢复点不等于当前仍在执行。 */
  snapshot(): SessionRuntimeSnapshot {
    const { processing, interaction, ...runtime } = this.options.read();
    const value = { ...runtime, context_usage: this.context_usage_state?.usage ?? undefined, context_usage_revision: this.context_usage_state?.revision, state: (runtime.recovery_error ? "failed" : interaction && runtime.live_execution ? "waiting_input"
      : runtime.live_execution ? "running" : runtime.model_retry && runtime.model_retry.status !== "expired" ? "failed" : "idle") as SessionRuntimeSnapshot["state"] };
    const key = JSON.stringify(value);
    if (key !== this.last_value) { this.last_value = key; this.revision += 1; }
    return { ...value, runtime_version: { instance_id: this.instance_id, revision: this.revision } };
  }

  /** 只接受数据库已提交投影，跨 Turn 和实例按持久 revision 排序。 */
  record_context_usage(state: SessionContextUsageState): void {
    if (this.context_usage_state && state.revision <= this.context_usage_state.revision) return;
    this.context_usage_state = structuredClone(state);
    this.publish();
  }

  /** status、runtime 与 typing 使用同一快照；临时 Hook 串行且不承担完成责任。 */
  publish(): void {
    const snapshot = this.snapshot();
    const key = JSON.stringify(snapshot);
    if (key !== this.last_snapshot) {
      this.last_snapshot = key;
      this.options.publish(snapshot);
    }
    const current_context = this.options.context();
    const context = current_context ?? this.effect_context;
    this.effect_context = current_context;
    const state = snapshot.state === "running" && current_context ? "running" : "idle";
    const effect_key = `${context?.session.turn_id ?? ""}:${state}`;
    if (!context || effect_key === this.last_effect) return;
    this.last_effect = effect_key;
    const options = this.options.effects;
    const hooks = options.get_hooks();
    const value: SessionExecutionStateHookValue = { session_id: options.session_id, turn_id: context.session.turn_id, state };
    this.effect_chain = this.effect_chain.then(async () => {
      try {
        await run_effect_point({ hooks, point_name: SESSION_HOOK_POINTS.execution_state,
          value: value as unknown as JsonValue,
          context: options.create_call_context({ turn_id: context.session.turn_id, abort_signal: context.lifecycle.abort_signal }) });
      } catch { /* 临时副作用不能改变原执行结果。 */ }
    });
  }
}
