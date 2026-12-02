/**
 * 失败请求的进程内描述与接收互斥。
 * 不持有活 Turn、工具绑定、信号或等待 Promise；失败执行可立即正常结束。
 */
import type { ModelCall, SessionModelRetry, SessionModelRetryInput, SessionModelRetryResult, SessionModelRetryReason } from "@downcity/type";
import type { SessionModelReplay, SessionModelInputValidation } from "@/types/session/SessionModelInput.js";
import type { SessionMessages } from "../messages/SessionMessages.js";
import { SessionRecoveryInvalidation } from "./SessionRecoveryInvalidation.js";
import { snapshot_model_input, validate_model_input } from "./SessionModelInput.js";

/** Session 独占的闲置失败请求；串行边界只覆盖短暂接收。 */
export class SessionModelRetryControl {
  private replay?: SessionModelReplay;
  private generation = 0;
  private invalidation_reason: SessionModelRetryReason = "unavailable";
  private submitting = false;
  private record?: SessionModelRetry;

  constructor(private readonly messages: SessionMessages, private readonly blocked: () => SessionModelRetryReason | undefined,
    private readonly start: (replay: SessionModelReplay) => Promise<NonNullable<SessionModelRetryResult["result"]>>, private readonly changed: () => void) {}

  /** 展示身份与执行权限分离；暂忙不会删除入口或伪造永久失效。 */
  current(): SessionModelRetry | undefined {
    if (!this.record) return undefined;
    if (!this.replay || this.submitting) return { ...this.record };
    const reason = this.blocked() ?? (this.record.reason === "storage_unavailable" ? "storage_unavailable" : undefined);
    return { ...this.record, status: reason === "finishing" ? "settling" : reason ? "blocked" : this.record.status, reason };
  }

  /** 在发布错误之前登记身份，canonical 首帧无需等待运行态。 */
  begin(binding: SessionModelRetryInput): void {
    this.replay = undefined;
    this.record = { ...binding, status: "settling", reason: "finishing" };
    this.changed();
  }

  /** 刷新必须给出明确结论；读取故障保留现场，不能把暂时不可读当成失效。 */
  async reconcile(): Promise<void> {
    const replay = this.replay;
    if (!replay || this.submitting || this.blocked()) return;
    try {
      await replay.validate();
      const message = await this.messages.read_message(replay.binding.message_id);
      if (!message || message.role !== "agent" || message.state !== "done" || message.turn_id !== replay.turn_id
        || message.current_error?.part_id !== replay.binding.error_part_id) {
        throw new SessionRecoveryInvalidation("checkpoint_changed", "Original Message checkpoint changed");
      }
      if (this.replay === replay) {
        this.record = { ...replay.binding, status: "ready" };
        this.changed();
      }
    } catch (error) {
      if (this.replay !== replay) return;
      if (error instanceof SessionRecoveryInvalidation) this.notify_input(error.reason);
      else {
        this.record = { ...replay.binding, status: "blocked", reason: "storage_unavailable" };
        this.changed();
      }
    }
  }

  /** 只缓存值快照和无 Turn 的重绑定工厂；失败发布期间的新输入也使本请求失效。 */
  async prepare_input(call: ModelCall, validate_config?: () => Promise<void>): Promise<SessionModelInputValidation> {
    const generation = this.generation;
    const snapshot = await snapshot_model_input({ call, versions: await this.messages.read_input_versions() });
    return { current: () => generation === this.generation, reason: () => generation === this.generation ? undefined : this.invalidation_reason, validate: async () => {
      if (generation !== this.generation) throw new SessionRecoveryInvalidation(this.invalidation_reason, "Session input changed");
      await validate_config?.();
      await validate_model_input(snapshot, call, await this.messages.read_input_versions());
      if (generation !== this.generation) throw new SessionRecoveryInvalidation(this.invalidation_reason, "Session input changed");
    } };
  }

  /** 登记失败描述后立即返回；执行所有者负责正常 finished 和资源释放。 */
  capture(replay: SessionModelReplay): void {
    this.replay = { ...replay, call: structuredClone(replay.call) };
    this.record = { ...replay.binding, status: "settling", reason: "finishing" };
    this.changed();
  }

  /** 同一锚点最多接收一次；接收未知由调用方读取权威快照。 */
  async submit(input: SessionModelRetryInput): Promise<SessionModelRetryResult> {
    const replay = this.replay;
    if (this.submitting || this.blocked() || !replay
      || replay.binding.message_id !== input.message_id || replay.binding.error_part_id !== input.error_part_id) {
      return { accepted: false, reason: "Failure unavailable or Session is busy" };
    }
    this.submitting = true;
    this.record = { ...replay.binding, status: "submitting" };
    this.changed();
    const generation = this.generation;
    let finished: Promise<NonNullable<SessionModelRetryResult["result"]>>;
    try {
      const versions = await this.messages.read_input_versions();
      if (versions.has_pending_interactions) return { accepted: false, reason: "Resolve the pending interaction before retrying" };
      try { await replay.validate(); } catch (error) {
        if (error instanceof SessionRecoveryInvalidation) this.notify_input(error.reason);
        else this.record = { ...replay.binding, status: "blocked", reason: "storage_unavailable" };
        return { accepted: false, reason: error instanceof Error ? error.message : "Original input unavailable" };
      }
      const message = await this.messages.read_message(replay.binding.message_id);
      if (!message || message.role !== "agent" || message.state !== "done" || message.turn_id !== replay.turn_id
        || message.current_error?.part_id !== replay.binding.error_part_id) {
        this.notify_input("checkpoint_changed");
        return { accepted: false, reason: "Original Message checkpoint changed" };
      }
      if (this.blocked() || generation !== this.generation || this.replay !== replay) {
        return { accepted: false, reason: "Session input changed" };
      }
      // 最终接收与入队同步完成，不在删除 Banner 的 I/O 间隙释放互斥。
      this.replay = undefined;
      finished = this.start({ ...replay, message_revision: message.revision });
    } catch {
      if (this.replay === replay) this.record = { ...replay.binding, status: "blocked", reason: "storage_unavailable" };
      return { accepted: false, reason: "Recovery state could not be read; refresh after restoring storage access" };
    } finally {
      this.submitting = false;
      if (this.replay === replay && this.record?.status === "submitting") this.record = { ...replay.binding, status: "ready" };
      this.changed();
    }
    try { return { accepted: true, result: await finished }; }
    finally {
      if (this.record?.error_part_id === input.error_part_id && this.record.status === "submitting") {
        this.record = undefined;
        this.changed();
      }
    }
  }

  /** 新输入、配置、停止或释放使旧请求失效；不影响任何执行的收尾。 */
  notify_input(reason: SessionModelRetryReason = "new_input"): void {
    this.generation += 1;
    this.invalidation_reason = reason;
    this.replay = undefined;
    if (this.record) this.record = { ...this.record, status: "expired", reason };
    this.changed();
  }
}
