/**
 * 单个 Session 的上下文推进入口。选定本次模型，按 Composer 声明捕获快照，
 * 统一推进结果和强制恢复错误。Session 负责用户可见的 Action 和日志。
 * 同一个 Composer 可由多个 Session 共用，主动压缩冷却必须留在这里。
 */
import { read_model_context_window } from "@downcity/type";
import { resolve_model_client } from "@/model/DeferredModelClient.js";
import type { SessionModel } from "@/session/SessionModel.js";
import type { StepInput } from "@/session/input/StepInput.js";
import type { SessionContextAdvanceInput, SessionComposer } from "@/types/session/SessionComposer.js";
import type { SessionStorage } from "@/types/store/SessionStorage.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import { is_hard_recovery } from "./ContextPolicy.js";
import { ContextCooldown } from "./compact/CompactCooldown.js";

/** 供请求预检识别，保留硬恢复失败的具体阶段与原因。 */
class ContextCompactionUnavailableError extends Error {
  readonly code = "context_compaction_unavailable";

  constructor(reason: string, detail: string) {
    super(`Context compaction unavailable: [${reason}] ${detail}`);
    this.name = "ContextCompactionUnavailableError";
  }
}

/** 仅在一次推进时读取配置和历史，不缓存模型、完整消息或事务。 */
export class ContextManager {
  private readonly cooldown = new ContextCooldown();

  constructor(
    private readonly composer: SessionComposer,
    private readonly session_model: Pick<SessionModel, "model" | "window_limit">,
    private readonly step_input: Pick<StepInput, "assert_model" | "identity" | "request_snapshot">,
    private readonly store: Pick<SessionStorage, "derived_store" | "list_messages">,
  ) {}

  /** 读版本必须先于读历史；running Action 只能在执行器确认需要摘要之后写入。 */
  async compact(action_id: string, turn: SessionTurnContext | undefined, hooks: Pick<SessionContextAdvanceInput,
    "trigger" | "on_advance_start" | "on_compaction_diagnostic" | "on_model_request_failure">) {
    const selected = turn ? turn.model : this.session_model.model;
    const limit = turn ? turn.context_window : this.session_model.window_limit;
    const abort_signal = turn?.lifecycle.abort_signal;
    abort_signal?.throwIfAborted();
    await this.step_input.assert_model(selected);
    const model = await resolve_model_client(selected);
    const derived = this.store.derived_store(this.composer.name);
    const request_snapshot = this.composer.uses_checkpoint && model
      ? await this.step_input.request_snapshot(model, turn) : undefined;
    const checkpoint_guard = this.composer.uses_checkpoint ? await derived.read_checkpoint_guard(action_id) : undefined;
    const history = await this.store.list_messages();
    abort_signal?.throwIfAborted();
    const result = await this.composer.advance_context({
      ...hooks, session: this.step_input.identity(), model, context_window: read_model_context_window(model) ?? limit,
      abort_signal, history, derived, request_snapshot, checkpoint_guard,
      observe_cooldown: this.cooldown.observe.bind(this.cooldown),
    });
    // 自定义 Composer 不一定使用 Checkpoint，不能为布尔结果虚构写入身份或节省量。
    if (typeof result === "boolean") return result
      ? { status: "completed" as const }
      : { status: "skipped" as const, detail: "The composer declined to advance this session." };
    if (result.status !== "completed" && is_hard_recovery(hooks.trigger)) {
      throw new ContextCompactionUnavailableError(result.reason, result.status === "failed" ? result.error.message : result.detail);
    }
    return result;
  }
}
