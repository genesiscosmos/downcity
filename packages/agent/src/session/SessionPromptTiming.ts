/**
 * 单次 SDK Prompt 的低开销时序观测。
 * 使用单调时钟，不持久化正文、request_id、调用对象或异常内容。接收以 canonical 提交
 * 回调为准，请求以模型流消费者的 request_start 为准，首字只接受非空 text_delta。
 * WeakMap 仅连接输入与当前 Turn；完成后解除关联，日志失败不影响接收或执行。
 */
import { randomUUID as random_uuid } from "node:crypto";
import type { Logger } from "@/utils/logger/Logger.js";
import type { AgentSessionTurnHandle } from "@/types/sdk/AgentSessionTurn.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";

const input_timings = new WeakMap<object, SessionPromptTiming>();
const turn_timings = new WeakMap<SessionTurnContext, Set<SessionPromptTiming>>();

/** 一次调用的观测状态，不参与 Session 的执行与恢复判断。 */
export class SessionPromptTiming {
  private readonly observation_id = random_uuid();
  private readonly started_at = performance.now();
  private accepted_at?: number;
  private request_at?: number;
  private first_text_at?: number;
  private context?: SessionTurnContext;
  private turn_id?: string;
  private completed = false;

  constructor(private readonly logger: Logger, private readonly session_id: string) {}

  /** 绑定归一化输入；不向 canonical 输入添加字段。 */
  bind(input: object): void { input_timings.set(input, this); }

  /** canonical 接收已完成；steer 等待其接收后的下一次模型请求。 */
  accept(context: SessionTurnContext): void {
    if (this.accepted_at !== undefined) return;
    this.accepted_at = performance.now();
    this.context = context;
    this.turn_id = context.session.turn_id;
    let timings = turn_timings.get(context);
    if (!timings) turn_timings.set(context, timings = new Set());
    timings.add(this);
    this.report("accepted");
  }

  /** 等待真实 Turn 收口；幂等回执不生成虚假的请求耗时。 */
  follow(handle: AgentSessionTurnHandle): void {
    this.turn_id = handle.id;
    if (this.accepted_at === undefined) this.report("existing");
    void handle.finished.then(result => this.finish(result.success ? "completed" : "failed"), () => this.finish("failed"));
  }

  /** 提交失败与取消只输出枚举状态。 */
  finish(phase: "completed" | "failed" | "rejected"): void {
    if (this.completed) return;
    this.completed = true;
    if (this.context) turn_timings.get(this.context)?.delete(this);
    this.report(phase);
  }

  /** 每个输入只记录接收后的首个请求与首段文本。 */
  model_boundary(phase: "request_start" | "first_text"): void {
    if (this.completed) return;
    if (phase === "request_start" && this.request_at === undefined) {
      this.request_at = performance.now();
      this.report(phase);
    } else if (phase === "first_text" && this.request_at !== undefined && this.first_text_at === undefined) {
      this.first_text_at = performance.now();
      this.report(phase);
      // 后续 token 不再遍历这个调用；最终汇总仍由 finished 驱动。
      if (this.context) turn_timings.get(this.context)?.delete(this);
    }
  }

  /** 非阻塞日志只包含随机关联 ID、Turn 身份、数值时序和阶段枚举。 */
  private report(phase: string): void {
    const now = performance.now();
    try {
      void this.logger.log("info", "[agent] prompt.timing", {
        observation_id: this.observation_id, session_id: this.session_id,
        ...(this.turn_id ? { turn_id: this.turn_id } : {}), phase,
        elapsed_ms: now - this.started_at,
        submit_to_accepted_ms: this.accepted_at === undefined ? null : this.accepted_at - this.started_at,
        accepted_to_request_ms: this.accepted_at === undefined || this.request_at === undefined ? null : this.request_at - this.accepted_at,
        request_to_first_text_ms: this.request_at === undefined || this.first_text_at === undefined ? null : this.first_text_at - this.request_at,
      }).catch(() => {});
    } catch { /* 观测不能改变业务结果。 */ }
  }
}

/** 接收回调连接输入与所属 Turn，不从 Promise 调度推断接收时刻。 */
export function accept_prompt_timing(input: object, context: SessionTurnContext): void {
  input_timings.get(input)?.accept(context);
}

/** 模型边界只影响已经 canonical 接收的调用。 */
export function report_prompt_model_boundary(context: SessionTurnContext, phase: "request_start" | "first_text"): void {
  for (const timing of turn_timings.get(context) ?? []) timing.model_boundary(phase);
}
