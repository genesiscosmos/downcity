/**
 * SessionLoop：Session Command Queue 的唯一消费者与 Turn 生命周期所有者。
 *
 * 关键点（中文）
 * - Prompt 会先构造成 Session Command，再由统一 FIFO 决定进入当前或下一 Turn。
 * - 不把调度逻辑塞进 Executor；Executor 继续只负责单次执行。
 * - Queue 由 Session 持有；这里不解释配置种类，只执行出队 Command。
 */

import { create_deferred, create_active_session_turn_state, create_turn_handle, assert_session_turn_stop, resolve_prompt_request_identity } from "./SessionTurnHandles.js";
import { isDeepStrictEqual } from "node:util";
import { nanoid } from "nanoid";
import { open_public_answer, revoke_public_answer } from "../SessionPublicAnswer.js";
import { accept_prompt_timing, type SessionPromptTiming } from "../SessionPromptTiming.js";
import { ModelResponseCommitFailure } from "@/model/ModelResponseCommitFailure.js";
import { ResultSaveFailure } from "@/model/results/ResultSaveFailure.js";
import { SessionFailure } from "@/session/SessionFailure.js";
import { reject_failed_session_turn } from "./SessionTurnFailure.js";
import { finalize_session_execution } from "./SessionTurnFinalization.js";
import { execute_program_stage, program_checkpoint, program_namespace, program_prompt, resume_program } from "./SessionProgram.js";
import type { SessionProgramSubmission } from "@/types/sdk/SessionProgram.js";
import type { PromptBlockDescriptor, SessionActionEvent, SessionInteractionLifecycle, SessionInteractionPort } from "@downcity/type";
import type { AgentSessionPromptInput, NormalizedAgentSessionPromptInput } from "@/types/sdk/AgentSessionPrompt.js";
import type { AgentSessionStopResult } from "@/types/sdk/AgentSessionStop.js";
import type { AgentSessionTurnHandle, AgentSessionTurnResult } from "@/types/sdk/AgentSessionTurn.js";
import { describe_prompt_blocks, set_turn_prompt_blocks, clear_turn_prompt_blocks } from "@/session/input/PromptBlocks.js";
import { latest_session_input, read_prompt_input, session_input_facts, type SessionInputFact } from "./SessionInputFacts.js";
import { normalize_prompt, assert_prompt_binding, persist_prompt_input, resolve_idempotent_prompt } from "./SessionPromptInputs.js";
import type { SessionStepExecutionInput, SessionTurnExecutionResult } from "@/types/session/SessionExecution.js";
import { is_provider_context_limit_error, SessionExecutor, type SessionExecutorPort } from "@/session/runner/SessionExecutor.js";
import type { StepInput } from "@/session/input/StepInput.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import { create_session_turn_context } from "@/session/loop/SessionTurnContext.js";
import { SessionEventHub } from "@/session/messages/SessionEventHub.js";
import { SessionState } from "@/session/loop/SessionState.js";
import { SessionMessages } from "@/session/messages/SessionMessages.js";
import { SessionAssistantOutputAdapter } from "@/session/messages/SessionAssistantOutputAdapter.js";
import { SessionQueue } from "@/session/loop/SessionQueue.js";
import type { PromptRequestIdentity, ActiveSessionTurnState, SessionDeferred, SessionLoopOptions } from "@/types/session/SessionLoop.js";
import type { SessionCommand, SessionCommandCompletion } from "@/types/session/SessionCommand.js";
import { create_session_model_request_warning } from "@/session/messages/SessionModelRequestWarning.js";
import { complete_session_turn, settle_session_turn, fail_session_turn, TURN_STOPPED_MESSAGE } from "@/session/loop/SessionTurnCompletion.js";
import { publish_session_turn_file_diff } from "@/session/loop/SessionTurnFileDiff.js";
import type { SessionTurnCompletionOptions } from "@/types/session/SessionTurnCompletion.js";
import { SessionModelRetryControl } from "../runner/SessionModelReplay.js";
import { SessionOccupation } from "./SessionOccupation.js";
import { SessionResultAcceptance } from "./SessionResultAcceptance.js";
import { SessionChildWorkLifecycle } from "./SessionChildWorkLifecycle.js";
import { SessionBusyError } from "@/session/SessionBusyError.js";
import { local_user_prompt_actor, session_prompt_actor_schema, same_session_prompt_actor } from "@/types/sdk/SessionPromptActor.js";
import type { SessionPromptActor } from "@/types/sdk/SessionPromptActor.js";
import { CompletionPersistenceError } from "./SessionCompletionJournal.js";
import { accept_background_input } from "./SessionBackgroundInput.js";
import { run_with_execution_lease } from "../SessionExecutionLease.js";
import { SessionExecutionState } from "./SessionExecutionState.js";
import { persist_command_completion } from "./SessionCommandCompletion.js";
import { create_model_retry_command } from "./SessionRetryCommand.js";
import type { SessionBackgroundInput, SessionBackgroundReceipt } from "@/types/session/SessionBackgroundInput.js";
import { accept_session_input, completion_unavailable, SessionInternalInput } from "./SessionInputAcceptance.js";
import { session_call_context, read_session_call_context } from "@downcity/type";

const QUEUED_PROMPT_CANCELLED_MESSAGE =
  "Prompt cancelled because session was stopped";

/**
 * Session 输入队列与 Turn 编排器。
 */
export class SessionLoop {
  private readonly session_id: string;
  /** 由 Agent 提供的写前日志，失败不能通过普通 Hook 吞掉。 */
  private readonly completions: SessionLoopOptions["completions"];
  private readonly session_descriptor: import("@downcity/type").SessionDescriptor;
  /** 子工作取消由独立模块管理，输入消费仍归本 Loop。 */
  private readonly child_work: SessionChildWorkLifecycle;
  /** 当前 Session 的目录解析器。 */
  private readonly get_workspace_path: SessionLoopOptions["get_workspace_path"];
  private readonly step_input: StepInput | null;
  private readonly session_executor: SessionExecutorPort;
  private readonly maintain_context: SessionLoopOptions["maintain_context"];
  private readonly state: SessionState;
  /** 原记录身份由 Session 存储拥有者提供。 */
  private readonly messages: SessionMessages;
  /** 可信结果共用 canonical 去重与并发接收屏障。 */
  private readonly result_acceptance: SessionResultAcceptance;
  private readonly events: SessionEventHub;
  private readonly logger: SessionLoopOptions["logger"];
  /** 读取当前生效的扩展处理器集合。 */
  private readonly get_hooks: SessionLoopOptions["get_hooks"];
  /** 构造当前 Turn 的调用环境快照。 */
  private readonly create_call_context: SessionLoopOptions["create_call_context"];
  private readonly interactions:
    SessionInteractionLifecycle & SessionInteractionPort;
  private readonly queue: SessionQueue;
  private pending_prompt_count = 0;
  /** 每个 Turn 暂存的内部输入，Step 完整结束后由同一 FIFO 提交。 */
  private readonly internal_inputs = new Map<string, SessionInternalInput>();
  /** 无权威完成日志的历史 Turn 阻止所有新输入，避免重放未知副作用。 */
  private unknown_turn_id?: string;
  /** 未确认持久化的只读故障，不能伪装为已保存的 canonical Error。 */
  private recovery_error?: import("@downcity/type").SessionRuntimeSnapshot["recovery_error"];
  /** 队列消费的同步状态，在发布事件前设置，避免订阅回调重入启动第二个消费器。 */
  private processing = false;
  /** 当前无 Turn 的维护命令仍需受回收保护。 */
  private maintenance_active = false;
  /** 普通输入仅允许同对象持续注入，预占用覆盖异步持久化。 */
  private readonly occupation = new SessionOccupation(() => this.execution?.publish());
  /** 停止窗口内拒绝新输入，防止停止后旧请求漂移到下一 Turn。 */
  private stopping = false;
  /** stop 代次使其之前尚未接收的异步提交失效。 */
  private stop_generation = 0;
  /** Turn 结果快照开始固定后关闭接收窗口。 */
  private closing = false;
  /** 首条接收期间同一幂等键的调用对象。 */
  private readonly pending_actors = new Map<string, SessionPromptActor>();
  /** canonical 恢复只初始化一次，所有输入共享同一恢复屏障。 */
  private occupation_initialized?: Promise<void>;
  /** 重启后尚未恢复执行的 Turn。 */
  private recovered_turn_id?: string;
  /** 恢复未结束执行时沿用原代次，显式重试则分配新代次。 */
  private recovered_execution_id?: string;
  /** 只有尚未开始模型调用的程序交接可以原位恢复。 */
  private recovered_program?: import("@/types/session/SessionMessages.js").SessionMessageResume;
  /** 恢复预占用在原 Turn 完成后释放。 */
  private recovered_release?: () => void;
  /** 结果日志故障保留的占用，只能在同对象恢复并可靠完成后释放。 */
  private readonly failed_releases: Array<() => void> = [];
  private active_turn: ActiveSessionTurnState | null = null;
  /** 尚未完成 canonical 接收的幂等 Prompt，防止进程内并发重复入队。 */
  private readonly pending_bindings = new Map<string, PromptBlockDescriptor[] | SessionProgramSubmission["binding"]>();
  private readonly pending_request_handles = new Map<string, Promise<AgentSessionTurnHandle>>();
  /** 手动重试与输入接收共用 Session 的步骤检查点。 */
  readonly model_retry: SessionModelRetryControl;
  /** 统一派生快照、事件和外部执行通知。 */
  readonly execution: SessionExecutionState;
  private readonly acquire_execution?: () => () => void;
  /** 创建 Turn 时同时捕获模型与窗口，后续配置变更留到下一轮。 */
  private readonly get_context_window: SessionLoopOptions["get_context_window"];
  private readonly get_model: SessionLoopOptions["get_model"];

  constructor(options: SessionLoopOptions) {
    this.get_model = options.get_model;
    this.get_context_window = options.get_context_window;
    this.acquire_execution = options.acquire_execution;
    this.session_id = String(options.session_id || "").trim();
    this.completions = options.completions;
    this.session_descriptor = read_session_call_context(options);
    this.child_work = new SessionChildWorkLifecycle(options.child_work, options.logger);
    this.get_workspace_path = options.get_workspace_path;
    this.maintain_context = options.maintain_context;
    this.state = options.state;
    this.messages = options.messages;
    this.result_acceptance = new SessionResultAcceptance(this.session_id, this.messages);
    this.events = options.events;
    this.logger = options.logger;
    this.get_hooks = options.get_hooks;
    this.create_call_context = options.create_call_context;
    this.queue = options.queue;
    this.interactions = options.interactions;
    this.model_retry = new SessionModelRetryControl(this.messages,
      () => this.unknown_turn_id ? "storage_unavailable" : this.stopping ? "busy"
        : this.messages.list_pending_interactions().length ? "pending_interaction"
        : this.has_live_execution() ? "finishing" : this.has_pending_command() ? "busy" : undefined,
      replay => this.enqueue_model_retry(replay), () => this.execution.publish());
    this.execution = new SessionExecutionState({
      read: () => ({ live_execution: this.has_live_execution(), active_turn_id: this.current_turn_id(),
        model_retry: this.model_retry.current(), recovery_error: this.recovery_error, reply_message_id: this.active_turn?.turn_context?.output.assistant?.reply_message_id, processing: this.processing,
        interaction: this.messages.blocked_on_user(this.current_turn_id()) }),
      publish: snapshot => this.events.publish({ mutation_id: nanoid(), variant: "session", type: "runtime",
        session_id: this.session_id, ...snapshot, created_at: Date.now() }),
      context: () => this.active_turn?.turn_context ?? undefined,
      effects: { session_id: this.session_id, get_hooks: this.get_hooks, create_call_context: this.create_call_context },
    });
    this.queue.on_enqueue(command => {
      if (command.kind !== "retry" && command.interrupt !== "defer") this.model_retry.notify_input();
      this.ensure_processing();
    });
    this.events.subscribe(mutation => {
      if (mutation.variant === "part" || mutation.variant === "message") this.execution.publish();
    });
    if (!this.session_id) {
      throw new Error("SessionLoop requires a non-empty session_id");
    }
    this.step_input = options.step_input ?? null;
    this.session_executor = options.executor ??
      new SessionExecutor({
        session_id: this.session_id,
        logger: this.logger,
        is_context_limit: is_provider_context_limit_error,
        advance_context: options.advance_context,
        retry_control: this.model_retry,
        record_context_usage: async () => this.execution.record_context_usage(await this.messages.read_context_usage()),
      });
  }
  /** 覆盖占用、等待执行和收口阶段，供归档边界同步校验。 */
  has_live_execution(): boolean {
    return this.occupation.occupied_by !== null || this.active_turn !== null || this.pending_prompt_count > 0 || this.maintenance_active;
  }
  /** 接收原失败请求的新执行；命令不向 canonical 历史追加输入。 */
  private enqueue_model_retry(replay: import("@/types/session/SessionModelInput.js").SessionModelReplay): Promise<AgentSessionTurnResult> {
    const release = this.occupation.acquire(local_user_prompt_actor, this.session_id);
    const finished = create_deferred<AgentSessionTurnResult>();
    this.queue.enqueue_command(create_model_retry_command({
      replay, active: () => this.require_active_turn(),
      cancel: () => { release(); finished.resolve({ turn_id: replay.turn_id, text: "", success: false, error: TURN_STOPPED_MESSAGE }); },
      completion: this.turn_completion_options(),
      execute: async active_turn => {
        void active_turn.deferred_finished.promise.then(finished.resolve, finished.reject);
        void active_turn.deferred_finished.promise.then(release, release);
        await this.step_input?.assert_model(active_turn.turn_context?.model, active_turn.turn_context ?? undefined);
        await (active_turn.turn_context!.output.assistant as SessionAssistantOutputAdapter).resume_message();
        await this.state.ensure_runnable(active_turn.turn_context?.model);
        return await this.execute_turn({ active_turn });
      },
      release: active_turn => {
        this.internal_inputs.delete(active_turn.turn_id);
        if (this.active_turn === active_turn) this.active_turn = null;
        release();
      },
    }));
    return finished.promise;
  }
  /** 程序绑定只作为运行时输入记账，禁止重试时自动接管不确定的执行。 */
  async execute(program: SessionProgramSubmission): Promise<AgentSessionTurnHandle> {
    return await this.submit_normalized_prompt(program_prompt(program));
  }
  /** 接收普通输入；缺省身份为本地用户，归一化后用于占用、去重与恢复。 */
  async prompt(input: AgentSessionPromptInput, options?: import("@/types/sdk/SessionPromptOptions.js").SessionPromptOptions, timing?: SessionPromptTiming): Promise<AgentSessionTurnHandle> {
    return await this.receive_prompt(input, false, options, timing);
  }
  /** 可信后台输入沿用占用身份，但 canonical 主体始终是 Agent input。 */
  async prompt_input(input: AgentSessionPromptInput): Promise<AgentSessionTurnHandle> {
    return await this.receive_prompt(input, true);
  }
  /** 以本次提交的对象身份关联预览，回调不进入输入事实和重放数据。 */
  private readonly public_observers = new WeakMap<NormalizedAgentSessionPromptInput, (text: string) => void>();

  /** 所有接收入口共享取消、Blocks 快照及 callback 校验。 */
  private async receive_prompt(input: AgentSessionPromptInput, force_input = false, options?: import("@/types/sdk/SessionPromptOptions.js").SessionPromptOptions, timing?: SessionPromptTiming): Promise<AgentSessionTurnHandle> {
    const { on_public_text, ...prompt } = input;
    const normalized = normalize_prompt(prompt, force_input, this.completions);
    if (!force_input && on_public_text && normalized.actor.kind === "runtime" && normalized.actor.namespace === "group") {
      this.public_observers.set(normalized, on_public_text);
    }
    timing?.bind(normalized);
    return await this.submit_normalized_prompt(normalized, options);
  }
  /** 已确定调用对象的接收流程；所有内部路径共用这一份实现。 */
  private async submit_normalized_prompt(
    input: NormalizedAgentSessionPromptInput,
    options?: import("@/types/sdk/SessionPromptOptions.js").SessionPromptOptions,
  ): Promise<AgentSessionTurnHandle> {
    const stop_generation = this.stop_generation;
    input.abort_signal?.throwIfAborted();
    await this.initialize_occupation();
    if (this.unknown_turn_id) throw completion_unavailable(this.unknown_turn_id);
    input.abort_signal?.throwIfAborted();
    const identity = resolve_prompt_request_identity(this.session_id, input.request_id);
    if (identity) {
      const previous = await read_prompt_input(this.messages, identity);
      input.abort_signal?.throwIfAborted();
      if (previous) {
        assert_prompt_binding(previous, input);
        const existing = await resolve_idempotent_prompt({ existing: previous, active_turn: this.active_turn, completions: this.completions, session_id: this.session_id });
        input.abort_signal?.throwIfAborted();
        if (existing) return existing;
      }
    }
    if (this.stopping || stop_generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
    if (this.closing && this.active_turn) {
      const current = this.occupation.occupied_by;
      if (current && !same_session_prompt_actor(current, input.actor)) {
        throw new SessionBusyError(this.session_id, current, this.current_turn_id());
      }
      await this.active_turn.deferred_finished.promise;
      input.abort_signal?.throwIfAborted();
      return await this.submit_normalized_prompt(input, options);
    }
    const pending_actor = identity ? this.pending_actors.get(identity.turn_id) : undefined;
    if (pending_actor && !same_session_prompt_actor(pending_actor, input.actor)) throw new Error("request_id belongs to a different Session prompt actor");
    const owner = this.occupation.occupied_by;
    if (owner && input.blocks?.length && !pending_actor) throw new Error("Prompt Blocks can only be installed when starting a Turn");
    this.model_retry.notify_input();
    const release = this.occupation.acquire(input.actor, this.session_id, this.current_turn_id());
    if (identity) this.pending_actors.set(identity.turn_id, input.actor);
    try {
      const handle = await this.submit_prompt(input, stop_generation, options);
      // 终态持久化失败时不释放占用，防止未知执行被新对象覆盖。
      const recovered_release = this.recovered_release;
      this.recovered_release = undefined;
      this.recovered_turn_id = undefined;
      this.recovered_execution_id = undefined;
      this.recovered_program = undefined;
      void handle.finished.then(() => {
        release(); recovered_release?.();
        for (const failed_release of this.failed_releases.splice(0)) failed_release();
      }, () => { this.failed_releases.push(release); if (recovered_release) this.failed_releases.push(recovered_release); });
      return handle;
    } catch (error) {
      if (this.active_turn) void this.active_turn.deferred_finished.promise.then(release, () => { this.failed_releases.push(release); });
      else release();
      throw error;
    } finally { if (identity) this.pending_actors.delete(identity.turn_id); }
  }
  /** 对外提供只读占用快照，运行态判断以同一事实源为准。 */
  occupied_by(): AgentSessionPromptInput["actor"] | null { return this.occupation.occupied_by; }
  /** 恢复本会话的可信占用；导入历史不恢复执行。后台续轮中断明确收口，避免冒险重放副作用。 */
  async initialize_occupation(): Promise<void> {
    this.occupation_initialized ??= (async () => {
      // SessionInteractions 的内存 waiter 不跨重启恢复；先收口旧请求，拒绝迟到响应。
      const close_orphaned = (this.interactions as SessionInteractionLifecycle & {
        close_orphaned?: () => Promise<void>;
      }).close_orphaned;
      if (close_orphaned) await close_orphaned.call(this.interactions);

      const history = await this.messages.list_history_messages();
      const latest_fact = latest_session_input(history);
      const latest = latest_fact?.message;
      if (!latest?.turn_id || latest.origin) return;
      // 工具 input 没有调用方记账，沿同一 Turn 的可信 prompt 恢复占用。
      const owner = session_input_facts(history).reverse().find((fact) => !fact.message.origin
        && fact.message.turn_id === latest.turn_id && fact.meta?.from);
      const from = owner?.meta?.from;
      if (!from) return;
      const completed = await this.completions?.read(this.session_id, latest.turn_id);
      if (completed) return;
      const latest_agent = [...history].reverse().find(message => message.role === "agent" && message.turn_id === latest.turn_id);
      const execution_id = latest_agent?.role === "agent" ? latest_agent.execution_id : undefined;
      const actor = session_prompt_actor_schema.parse(from);
      if (!this.completions) {
        this.unknown_turn_id = latest.turn_id;
        this.recovered_turn_id = latest.turn_id;
        this.recovered_execution_id = execution_id;
        this.recovered_release = this.occupation.acquire(actor, this.session_id, latest.turn_id);
        return;
      }
      const program = actor.kind === "runtime" && actor.namespace === program_namespace;
      if (program) this.recovered_program = program_checkpoint(history, latest);
      if (history.some(message => message.turn_id === latest.turn_id && message.role === "agent"
        && message.parts.some(part => part.type === "error"))
        || (actor.kind === "runtime" && actor.namespace === "session_background") || (program && !this.recovered_program)) {
        const interrupted = create_active_session_turn_state(latest.turn_id);
        if (execution_id) interrupted.execution_id = execution_id;
        interrupted.turn_context = this.create_turn_context(interrupted);
        this.active_turn = interrupted;
        await this.fail_active_turn(interrupted, new Error("Execution was interrupted; saved input and completed results are preserved. Review before starting a new request."));
        await interrupted.deferred_finished.promise;
        this.closing = false;
        return;
      }
      this.recovered_turn_id = latest.turn_id;
      this.recovered_execution_id = execution_id;
      this.recovered_release = this.occupation.acquire(actor, this.session_id, latest.turn_id);
    })();
    const initialization = this.occupation_initialized;
    try { await initialization; } catch (error) {
      if (this.occupation_initialized === initialization) this.occupation_initialized = undefined;
      throw error;
    }
  }
  /** 可信后台接收共用现有 FIFO；跨停止代次的异步检查不得放行。 */
  async accept_background_result(input: SessionBackgroundInput): Promise<SessionBackgroundReceipt> {
    const generation = this.stop_generation;
    await this.initialize_occupation();
    if (this.unknown_turn_id) throw completion_unavailable(this.unknown_turn_id);
    return await accept_background_input({ session_id: this.session_id, messages: this.messages,
      completions: this.completions, loop: this,
      is_current: () => !this.stopping && generation === this.stop_generation }, input);
  }
  /** 可信结果注入指定活动 Turn，并保留原调用 Turn 来源；调用方先验证持久化委派记录。 */
  async accept_delegation_result(turn_id: string, request_id: string, query: AgentSessionPromptInput["query"], execution_id?: string, source_turn_id = turn_id): Promise<boolean> {
    const generation = this.stop_generation;
    return await this.result_acceptance.accept(source_turn_id, request_id, query, async (identity, parts) => {
      const actor = this.occupation.occupied_by;
      if (execution_id && this.current_execution_id() !== execution_id) return false;
      if (!actor || this.stopping || generation !== this.stop_generation || this.closing || this.active_turn?.turn_id !== turn_id) return false;
      // 检查目标后同步入队，不允许迟到结果漂移到下一 Turn。
      const content = typeof parts === "string" ? [{ type: "text" as const, text: parts }] : parts;
      await this.enqueue_prompt({ actor, request_id, query: [
        { type: "context", tag: "background_source", context: JSON.stringify({ caller_turn_id: source_turn_id }) }, ...content,
      ], input_kind: "input" }, identity);
      return true;
    });
  }
  /** 已通过占用校验的请求沿用幂等接收和 Session 队列。 */
  private async submit_prompt(input: NormalizedAgentSessionPromptInput, stop_generation: number, options?: import("@/types/sdk/SessionPromptOptions.js").SessionPromptOptions): Promise<AgentSessionTurnHandle> {
    await this.state.ensure_ready_for_execution();
    input.abort_signal?.throwIfAborted();
    if (this.stopping || stop_generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
    const request_identity = resolve_prompt_request_identity(this.session_id, input.request_id);
    if (!request_identity) {
      if (this.closing && this.active_turn) await this.active_turn.deferred_finished.promise;
      if (this.stopping || stop_generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
      return await this.enqueue_prompt(input, undefined, undefined, options?.on_queued);
    }
    const pending_handle = this.pending_request_handles.get(request_identity.turn_id);
    const binding = input.program?.binding ?? describe_prompt_blocks(input.blocks ?? []);
    if (pending_handle) {
      if (!isDeepStrictEqual(this.pending_bindings.get(request_identity.turn_id), binding)) throw new Error(input.program ? "request_id already belongs to a different program version or input" : "request_id already belongs to different Prompt Blocks or query");
      const handle = await pending_handle;
      input.abort_signal?.throwIfAborted();
      return handle;
    }
    this.pending_bindings.set(request_identity.turn_id, binding);
    const operation = this.prompt_with_identity(input, request_identity, stop_generation, options);
    this.pending_request_handles.set(request_identity.turn_id, operation);
    try {
      return await operation;
    } finally {
      if (this.pending_request_handles.get(request_identity.turn_id) === operation) {
        this.pending_request_handles.delete(request_identity.turn_id);
        this.pending_bindings.delete(request_identity.turn_id);
      }
    }
  }

  /** 解析已有幂等结果，或把同一个稳定 Prompt 加入队列。 */
  private async prompt_with_identity(
    input: NormalizedAgentSessionPromptInput,
    request_identity: PromptRequestIdentity,
    stop_generation = this.stop_generation,
    options?: import("@/types/sdk/SessionPromptOptions.js").SessionPromptOptions,
  ): Promise<AgentSessionTurnHandle> {
    const previous = await read_prompt_input(this.messages, request_identity);
    input.abort_signal?.throwIfAborted();
    if (previous) assert_prompt_binding(previous, input);
    const existing_handle = await resolve_idempotent_prompt({ existing: previous, active_turn: this.active_turn, completions: this.completions, session_id: this.session_id });
    input.abort_signal?.throwIfAborted();
    if (existing_handle) return existing_handle;
    // 本方法入口已经重新查询 canonical；只复用本次事实，不复用提交前的不存在结果。
    const persisted_message = previous;
    input.abort_signal?.throwIfAborted();
    if (this.stopping || stop_generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
    if (this.closing && this.active_turn) {
      await this.active_turn.deferred_finished.promise;
      if (stop_generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
    }
    // 自动接收不得恢复未知副作用；检查位于最后一次 canonical 查询后的真实入队边界。
    if (input.program && (persisted_message || this.recovered_turn_id)) {
      input = { ...input, program: resume_program(input.program, request_identity.turn_id, persisted_message?.message, this.recovered_program) };
    } else if (persisted_message && options?.resume_interrupted === false) {
      throw Object.assign(new Error("session_interrupted: review canonical input before resuming"), {
        code: "session_interrupted", turn_id: persisted_message.message.turn_id ?? request_identity.turn_id,
      });
    }
    // 已丢失执行方的请求只能失败收口，不允许通过重试接管未知副作用。
    const lost_blocks = persisted_message?.meta?.blocks !== undefined;
    // 稳定身份属于输入；检查点合并可能把它绑定到另一条实际 Turn。
    return await this.enqueue_prompt(lost_blocks ? { ...input, blocks: undefined } : input, persisted_message
      ? { ...request_identity, turn_id: persisted_message.message.turn_id ?? request_identity.turn_id }
      : request_identity, persisted_message ?? undefined, options?.on_queued);
  }

  /** 共用 Session FIFO。只有对话输入能在模型检查点合并；程序始终单独成轮。 */
  private async enqueue_prompt(
    input: NormalizedAgentSessionPromptInput,
    request_identity?: PromptRequestIdentity,
    persisted_message?: SessionInputFact,
    on_queued?: () => void,
  ): Promise<AgentSessionTurnHandle> {
    input.abort_signal?.throwIfAborted();
    const deferred_handle = create_deferred<AgentSessionTurnHandle>();
    const generation = this.stop_generation;
    if (!input.program) this.pending_prompt_count += 1;
    this.enqueue_command({
      kind: input.program ? "program" : "prompt",
      ...((this.recovered_turn_id || request_identity) ? { turn_id: this.recovered_turn_id ?? request_identity!.turn_id } : {}),
      execute: async () => {
        await this.execute_prompt_command(
          input,
          deferred_handle,
          request_identity,
          persisted_message,
          generation,
        );
      },
      cancel: () => {
        if (!input.program) this.pending_prompt_count = Math.max(0, this.pending_prompt_count - 1);
        // 幂等输入尚未写入 canonical history 时，取消代表提交失败。
        // 明确拒绝使调用方保留待投递记录，避免把合成取消句柄当作接受回执。
        deferred_handle.reject(new Error(QUEUED_PROMPT_CANCELLED_MESSAGE));
      },
    });
    // 已交给 FIFO 的命令不可因宿主观察者抛错而被判为拒收。
    try { on_queued?.(); } catch { /* 仍以真实接收结果结算 prompt。 */ }
    return await deferred_handle.promise;
  }

  /** 追加 Command，并确保空闲 Session 也会主动消费维护操作。 */
  enqueue_command(command: SessionCommand): void {
    this.queue.enqueue_command(command);
  }

  /** 是否存在等待并入下一模型步骤的输入。 */
  has_pending_prompt(): boolean {
    return this.pending_prompt_count > 0 || Boolean(this.active_turn && this.internal_inputs.get(this.active_turn.turn_id)?.has_pending());
  }

  /** 是否存在等待检查点执行的命令。 */
  has_pending_command(): boolean {
    return this.queue.has_command();
  }

  /** 返回当前正在消费 Session Command 的 Turn 标识。 */
  get_active_turn_id(): string {
    return this.require_active_turn().turn_id;
  }

  /** 当前实际执行身份；恢复尚未运行时返回已保存的代次。 */
  current_execution_id(): string | undefined { return this.active_turn?.execution_id ?? this.recovered_execution_id; }

  /** 返回活动或待恢复的 Turn 标识；Session 空闲时返回 undefined。 */
  current_turn_id(): string | undefined { return this.active_turn?.turn_id ?? this.recovered_turn_id; }

  /** 调度循环或排队命令仍活动时，禁止并行绕过输入队列执行。 */
  is_active(): boolean {
    return this.processing || this.has_pending_command();
  }

  /**
   * 停止当前 turn，并取消尚未被吸收的排队 prompt。
   */
  async stop(expected_turn_id?: string, expected_message?: import("@downcity/type").SessionMessageCheckpoint): Promise<AgentSessionStopResult> {
    const observed_turn = this.active_turn;
    const observed_id = this.current_turn_id();
    const turn_changed = () => Object.assign(new Error("Session Turn changed before stop"), { code: "turn_changed" });
    assert_session_turn_stop(observed_turn, observed_id, expected_turn_id, expected_message);
    // 停止请求在首个 await 前封闭接收并撤销原步骤，Retry 清除错误期间也不能抢先复活。
    this.model_retry.notify_input("stopped");
    this.stopping = true;
    const stop_generation = ++this.stop_generation;
    observed_turn?.turn_context?.lifecycle.abort(new Error(TURN_STOPPED_MESSAGE));
    try {
      await this.initialize_occupation();
      if (this.unknown_turn_id) throw completion_unavailable(this.unknown_turn_id);
      if (expected_turn_id && expected_turn_id !== this.current_turn_id() && expected_turn_id !== observed_turn?.turn_id) throw turn_changed();
      // 先封闭当前代次的新委派，再取消历史 Turn 留下的独立子工作。
      const stopping_context = observed_turn?.turn_context ?? this.active_turn?.turn_context;
      if (stopping_context) await this.child_work.cancel(stopping_context);
      const stopped_children = await this.child_work.stop({ session_id: this.session_id, ...this.session_descriptor });
      if (!this.active_turn && this.recovered_turn_id) {
        const recovered = create_active_session_turn_state(this.recovered_turn_id);
        if (this.recovered_execution_id) recovered.execution_id = this.recovered_execution_id;
        recovered.turn_context = this.create_turn_context(recovered);
        this.active_turn = recovered;
        if (this.recovered_program) {
          try { await (recovered.turn_context.output.assistant as SessionAssistantOutputAdapter).resume_message(this.recovered_program); }
          catch { await this.logger.log("warn", "[agent] program.stop_checkpoint_unavailable", { turn_id: recovered.turn_id }).catch(() => {}); }
          this.recovered_program = undefined;
        }
        recovered.turn_context.lifecycle.abort(new Error(TURN_STOPPED_MESSAGE));
        await this.fail_active_turn(recovered, new Error(TURN_STOPPED_MESSAGE));
        await recovered.deferred_finished.promise;
        this.recovered_release?.();
        this.recovered_release = undefined;
        this.recovered_turn_id = undefined;
        this.recovered_execution_id = undefined;
        for (const release of this.failed_releases.splice(0)) release();
        await settle_session_turn(this.turn_completion_options(), recovered);
        return { stopped: true, turn_id: recovered.turn_id, cancelled_queued_prompts: 0, reason: "stopped" };
      }
      if (observed_turn && this.active_turn && this.active_turn !== observed_turn) throw turn_changed();
      const active_turn = observed_turn ?? this.active_turn;
      const cancelled_queued_prompts = this.cancel_queued_prompts();
      active_turn?.turn_context?.lifecycle.abort(new Error(TURN_STOPPED_MESSAGE));
      await Promise.all([
        this.interactions.cancel_all("turn_stopped"),
        active_turn?.turn_context ? this.child_work.cancel(active_turn.turn_context) : Promise.resolve(),
      ]);
      if (active_turn) await active_turn.deferred_finished.promise;
      const stopped = Boolean(active_turn || cancelled_queued_prompts > 0 || stopped_children);
      return { stopped, ...(active_turn ? { turn_id: active_turn.turn_id } : {}),
        cancelled_queued_prompts, reason: stopped ? "stopped" : "idle" };
    } finally {
      if (this.stop_generation === stop_generation) this.stopping = false;
      this.execution.publish();
    }
  }

  private ensure_processing(): void {
    if (this.processing) return;
    this.processing = true;
    this.execution.publish();
    void this.process_loop().finally(async () => {
      this.processing = false;
      if (this.has_pending_command()) {
        this.ensure_processing();
      } else {
        await this.model_retry.reconcile();
        this.execution.publish();
      }
    });
  }

  private async process_loop(): Promise<void> {
    while (this.has_pending_command()) {
      const command = this.queue.take_next();
      if (!command) return;
      if (command.kind === "maintenance") {
        await this.execute_maintenance_command(command);
        continue;
      }

      const turn_id = command.turn_id || `turn:${this.session_id}:${Date.now()}:${nanoid(6)}`;
      const active_turn = Object.assign(create_active_session_turn_state(turn_id), { replay: command.replay, is_retry: command.kind === "retry", settle_after_release: true });
      if (command.kind !== "retry" && turn_id === this.recovered_turn_id && this.recovered_execution_id) {
        active_turn.execution_id = this.recovered_execution_id;
      }
      if (command.replay) active_turn.resumed_message = { message_id: command.replay.binding.message_id, revision: command.replay.message_revision! };
      this.active_turn = active_turn;
      this.closing = false;
      active_turn.turn_context = this.create_turn_context(active_turn);
      this.execution.publish();
      this.events.publish({
        mutation_id: nanoid(),
        variant: "turn",
        type: "start",
        session_id: this.session_id,
        turn_id,
        status: "running",
        created_at: Date.now(),
      });

      try {
        await run_with_execution_lease(this.acquire_execution, async () => {
          try { await this.execute_command(command); }
          catch (error) { await this.fail_active_turn(active_turn, error); }
          finally {
            active_turn.replay = undefined;
            if (!this.internal_inputs.get(active_turn.turn_id)?.has_pending()) this.internal_inputs.delete(active_turn.turn_id);
          }
        });
        await settle_session_turn(this.turn_completion_options(), active_turn);
      } finally {
        active_turn.turn_context = null;
      }
      this.execution.publish();
    }
  }

  /** 在没有 Active Turn 时执行 Session 级维护命令。 */
  private async execute_maintenance_command(command: SessionCommand): Promise<void> {
    this.maintenance_active = true;
    try {
      await this.execute_command(command);
    } catch (error) {
      try {
        await this.logger.log("warn", "[agent] session maintenance command failed", {
          session_id: this.session_id,
          error: error instanceof Error ? error.message : String(error),
        });
      } catch {
        // Maintenance Command 已经失败，日志失败不能阻止后续 Command 继续执行。
      }
    } finally { this.maintenance_active = false; }
  }

  private cancel_queued_prompts(): number {
    return this.queue.cancel();
  }

  /** 下一 Step 检查点按入队顺序提交配置与 steer。 */
  private async drain_queued_inputs(): Promise<void> {
    for (const command of this.queue.snapshot()) {
      if (command.kind === "program" || !this.queue.take(command)) continue;
      // 不恢复已经执行的 Command；输入边界失败必须终止 Step，不能继续请求模型。
      await this.execute_command(command);
    }
  }

  /** 收尾只执行维护命令，配置 Action 归当前消息，排队的 Prompt 留给下一轮。 */
  private async drain_queued_maintenance_commands(): Promise<void> {
    for (const command of this.queue.snapshot()) {
      if (command.kind !== "maintenance" || !this.queue.take(command)) continue;
      await this.execute_command(command);
    }
  }

  /** 执行 Command，并尽力持久化其声明的 canonical 完成信息。 */
  private async execute_command(command: SessionCommand): Promise<void> {
    await command.execute(this.active_turn?.turn_context ?? undefined);
    const completion = command.completion;
    if (!completion) return;
    await persist_command_completion({ completion, turn_id: this.current_turn_id(), session_id: this.session_id,
      messages: this.messages, logger: this.logger });
  }

  /** 接收首个执行输入，后续仅允许同轮对话补充。 */
  private async execute_prompt_command(
    input: NormalizedAgentSessionPromptInput,
    deferred_handle: SessionDeferred<AgentSessionTurnHandle>,
    identity?: PromptRequestIdentity,
    persisted_message?: SessionInputFact,
    generation = this.stop_generation,
  ): Promise<void> {
    const active_turn = this.require_active_turn();
    const turn_context = active_turn.turn_context!;
    let accepted = false;
    const assert_receivable = () => {
      input.abort_signal?.throwIfAborted();
      turn_context.lifecycle.abort_signal.throwIfAborted();
      if (this.stopping || generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
    };
    const receive = async (close_previous: boolean) => await accept_session_input({
      turn_context, close_previous, assert_receivable,
      persist: async () => {
        if (persisted_message) return persisted_message.input;
        const fact = await persist_prompt_input({ prompt: input, turn_context, messages: this.messages,
          project_root: this.get_workspace_path(), identity, assert_receivable });
        if (!input.program) this.state.schedule_title_generation(turn_context.model);
        return fact;
      },
      accepted: () => {
        accept_prompt_timing(input, turn_context);
        accepted = true;
        deferred_handle.resolve(create_turn_handle(active_turn));
      },
    });
    if (!input.program) this.pending_prompt_count = Math.max(0, this.pending_prompt_count - 1);
    if (active_turn.prompt_started) {
      revoke_public_answer(turn_context);
      try { await receive(true); } catch (error) {
        if (accepted) throw error;
        deferred_handle.reject(error);
      }
      return;
    }

    if (active_turn.turn_context && input.blocks?.length) {
      set_turn_prompt_blocks(active_turn.turn_context, input.blocks);
    }
    active_turn.prompt_started = true;
    try {
      if (persisted_message?.meta?.blocks !== undefined) {
        throw new Error("Caller Block execution was interrupted; automatic replay is unavailable");
      }
      if (!input.program) await this.require_model(turn_context);
      const observer = this.public_observers.get(input);
      if (observer && !persisted_message && !this.recovered_turn_id && !input.program) {
        open_public_answer(turn_context, observer, active_turn.deferred_finished.promise);
      }
      await receive(false);
      const result = await this.execute_turn({ active_turn, program: input.program });
      const final_result = await complete_session_turn(
        this.turn_completion_options(),
        active_turn,
        result,
      );
      if (this.active_turn === active_turn) this.active_turn = null;
      if (!active_turn.settle_after_release) active_turn.deferred_finished.resolve(final_result);
    } catch (error) {
      this.closing = true;
      this.cancel_queued_prompts();
      revoke_public_answer(turn_context);
      // 幂等输入尚未入库时拒绝提交，调用方可以保留原请求重试。
      if (!accepted) deferred_handle.reject(error);
      await this.fail_active_turn(active_turn, error);
    } finally {
      if (!this.internal_inputs.get(active_turn.turn_id)?.has_pending()) this.internal_inputs.delete(active_turn.turn_id);
      if (active_turn.turn_context) clear_turn_prompt_blocks(active_turn.turn_context);
    }
  }

  /** 读取当前正在消费 Session Command 的 Active Turn。 */
  private require_active_turn(): ActiveSessionTurnState {
    if (this.active_turn) return this.active_turn;
    throw new Error("Session Command requires an active Turn");
  }

  /** 以失败结果结束当前 Active Turn，并尽力持久化包含 Error Part 的 Agent Message。 */
  private async fail_active_turn(
    active_turn: ActiveSessionTurnState,
    error: unknown,
  ): Promise<void> {
    this.closing = true;
    this.cancel_queued_prompts();
    try { if (active_turn.turn_context) await this.child_work.cancel(active_turn.turn_context); }
    catch (failure) { error = new SessionFailure("cancel_children", error, failure); }
    try { await this.internal_inputs.get(active_turn.turn_id)?.flush(); } catch (failure) {
      // 暂存输入无法落盘时保留内存事实并关闭接收，禁止下一 Turn 重放未知状态。
      this.unknown_turn_id = active_turn.turn_id;
      error = new SessionFailure("flush_inputs", error, failure);
    }
    if (error instanceof SessionFailure) {
      this.record_storage_failure(active_turn, "finalization");
      this.unknown_turn_id = active_turn.turn_id;
      if (this.active_turn === active_turn) this.active_turn = null;
      await reject_failed_session_turn(active_turn, error, this.logger, this.session_id);
      return;
    }
    if (error instanceof CompletionPersistenceError) {
      this.record_storage_failure(active_turn, "finalization");
      this.recovered_turn_id = active_turn.turn_id;
      this.recovered_execution_id = active_turn.execution_id;
      if (this.active_turn === active_turn) this.active_turn = null;
      await reject_failed_session_turn(active_turn, error, this.logger, this.session_id);
      return;
    }
    let final_result: AgentSessionTurnResult;
    try {
      const prepared = active_turn.prepared_completion ?? (active_turn.is_retry ? undefined
        : await this.completions?.read(this.session_id, active_turn.turn_id));
      final_result = prepared
        ? await complete_session_turn(this.turn_completion_options(), active_turn, prepared.result)
        : await fail_session_turn(this.turn_completion_options(), active_turn, error);
    } catch (failure) {
      this.record_storage_failure(active_turn, "finalization");
      if (this.active_turn === active_turn) this.active_turn = null;
      await reject_failed_session_turn(active_turn, new SessionFailure("turn_finalize", error, failure), this.logger, this.session_id);
      return;
    }
    if (this.active_turn === active_turn) this.active_turn = null;
    if (!active_turn.settle_after_release) active_turn.deferred_finished.resolve(final_result);
  }

  /** 保存失败只发布事实并封闭后续执行；第一批不暂存或补写原结果。 */
  private record_storage_failure(active: ActiveSessionTurnState, operation: NonNullable<import("@downcity/type").SessionRuntimeSnapshot["recovery_error"]>["operation"]): void {
    this.unknown_turn_id = active.turn_id;
    this.recovery_error = { turn_id: active.turn_id, message_id: active.turn_context?.output.assistant?.reply_message_id, operation };
    this.model_retry.notify_input("storage_unavailable");
    this.execution.publish();
  }

  /** 只在明确进入模型路径时检查模型配置与授权。 */
  private async require_model(turn: SessionTurnContext): Promise<void> {
    await this.state.ensure_runnable(turn.model);
    await this.step_input?.assert_model(turn.model, turn);
  }

  private async execute_turn(input: {
    /** 本次 execute 的宿主凭据，模型 Step 重试不携带。 */
    program?: SessionProgramSubmission;
    /** 当前活动 Turn。 */
    active_turn: ActiveSessionTurnState;
  }): Promise<SessionTurnExecutionResult> {
    const turn_context = input.active_turn.turn_context;
    if (!turn_context?.output.assistant) {
      throw new Error("Active Session Turn requires an initialized context");
    }
    let result: SessionTurnExecutionResult;
    try {
      const done = input.program && await execute_program_stage(input.program, turn_context, () => this.require_model(turn_context));
      result = done ?? await this.run_turn_with_context_advance(turn_context);
    } catch (error) {
      if (error instanceof SessionFailure) throw error;
      result = {
        failure: error,
        text: "",
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (result.failure instanceof ModelResponseCommitFailure || result.failure instanceof ResultSaveFailure) {
      this.record_storage_failure(input.active_turn, result.failure instanceof ModelResponseCommitFailure ? "model_response" : "tool_result");
    }
    try {
      // 当前 Turn 结束后直接收口；Child 结果会作为新的后台输入在后续 Turn 处理。
      while (result.success && !turn_context.lifecycle.abort_signal.aborted
        && this.has_pending_prompt()) {
        await turn_context.input.checkpoint();
        if (turn_context.lifecycle.abort_signal.aborted) break;
        // 迟到输入仍属于同一 Turn；由下一次执行消费压力，不能再把旧信号叠加到结果上。
        result = await this.run_turn_with_context_advance(turn_context, result);
      }
      // 从最后检查输入队列到关闭接收窗口之间没有 await。
      this.closing = true;
      if (!result.success || turn_context.lifecycle.abort_signal.aborted) {
        if (turn_context.lifecycle.abort_signal.aborted) this.cancel_queued_prompts();
        await this.child_work.cancel(turn_context);
      }
      // 执行器已退出，活跃 Step 已结束；停止也不得丢弃此前接受暂存的内部输入。
      await this.internal_inputs.get(input.active_turn.turn_id)?.flush();

      await finalize_session_execution(this.turn_completion_options(), input.active_turn, result,
        this.get_workspace_path(), async () => {
          await this.drain_queued_maintenance_commands();
          if (!result.success || !result.compact_required || turn_context.lifecycle.abort_signal.aborted) return;
          // Session 单独记录主动压缩的失败 Action；不能把已经完成的工作改判为失败。
          try {
            await this.maintain_context(turn_context);
          } catch (error) {
            await this.logger.log("warn", "[agent] context.maintenance_failed", {
              session_id: this.session_id, turn_id: input.active_turn.turn_id,
              error: error instanceof Error ? error.message : String(error),
            }).catch(() => {});
          }
        });

      return {
        text: result.text,
        success: result.success,
        ...(result.error ? { error: result.error } : {}),
      };
    } catch (failure) {
      if (!result.success) throw new SessionFailure("turn_finalize", result.failure ?? new Error(result.error), failure);
      throw failure;
    }
  }

  /** 执行 Turn；模型失败重试复用原步骤，上下文推进才重新装配输入。 */
  private async run_turn_with_context_advance(
    turn_context: SessionTurnContext,
    previous?: SessionTurnExecutionResult,
  ): Promise<SessionTurnExecutionResult> {
    turn_context.lifecycle.abort_signal.throwIfAborted();
    this.execution.publish();
    const replay = this.active_turn?.replay;
    if (this.active_turn) this.active_turn.replay = undefined;
    return await this.session_executor.execute({
      turn_context,
      ...(previous ? { continuation: { compact_required: previous.compact_required, compact_handled: previous.compact_handled } } : {}),
      ...(replay ? { checkpoint: replay.checkpoint, initial_step: { ...await replay.bind(turn_context), retry_step_id: replay.step_id, call: structuredClone(replay.call), validate_replay: replay.validate } } : {}),
      resolve_step_input: async (advance_count) => {
        const input = await this.require_step_input(turn_context, advance_count);
        turn_context.lifecycle.abort_signal.throwIfAborted();
        return input;
      },
    });
  }

  /** 解析下一 Step 输入；自带执行器必须拥有自己的装配能力。 */
  private async require_step_input(
    turn_context: SessionTurnContext,
    advance_count: number,
  ): Promise<SessionStepExecutionInput> {
    const step_input = this.step_input;
    if (!step_input) {
      throw new Error(
        "SessionLoop was given an executor and cannot assemble step input",
      );
    }
    // max-steps finalization 会直接 compose，不经过 Executor 的普通 checkpoint。
    await this.drain_queued_inputs();
    turn_context.lifecycle.abort_signal.throwIfAborted();
    return await step_input.build(turn_context, advance_count);
  }

  /** 在 Turn 创建时建立其唯一执行上下文和 Assistant 输出端口。 */
  private create_turn_context(
    active_turn: ActiveSessionTurnState,
  ): SessionTurnContext {
    const assistant_output = new SessionAssistantOutputAdapter({
      turn_id: active_turn.turn_id,
      execution_id: active_turn.execution_id,
      messages: this.messages, on_reply_change: () => this.execution.publish(),
      ...(active_turn.replay ? { resume: { message_id: active_turn.replay.binding.message_id,
        revision: active_turn.replay.message_revision!, error_part_id: active_turn.replay.binding.error_part_id } } : {}),
      assert_resumable: () => { active_turn.turn_context?.lifecycle.abort_signal.throwIfAborted(); },
      assert_current: () => {
        if (this.active_turn !== active_turn) throw new Error("Session output owner changed");
      },
    });
    const generation = this.stop_generation;
    const internal_input = new SessionInternalInput({
      turn_id: active_turn.turn_id, queue: this.queue,
      get_context: () => active_turn.turn_context!,
      assert_receivable: () => {
        active_turn.turn_context?.lifecycle.abort_signal.throwIfAborted();
        if (this.active_turn !== active_turn || this.stopping || generation !== this.stop_generation) throw new Error(QUEUED_PROMPT_CANCELLED_MESSAGE);
      },
    });
    this.internal_inputs.set(active_turn.turn_id, internal_input);
    return create_session_turn_context({
      model: this.get_model(),
      context_window: this.get_context_window?.(),
      turn_id: active_turn.turn_id,
      execution_id: active_turn.execution_id,
      session_id: this.session_id,
      ...session_call_context(this.session_descriptor),
      project_root: this.get_workspace_path(),
      commit_step_input: () => this.drain_queued_inputs(),
      append_input: async (input) => internal_input.stage(input),
      has_pending_step_input: () => this.has_pending_prompt(),
      assistant_output,
      interactions: this.interactions,
      on_effects_changed: (effects) => {
        publish_session_turn_file_diff({
          session_id: this.session_id,
          turn_id: active_turn.turn_id,
          workspace_path: this.get_workspace_path(),
          effects,
          publish: (mutation) => this.events.publish(mutation),
          logger: this.logger,
        });
      },
      publish_action: async (event) => {
        await this.persist_action_event(event);
      },
      report_model_request_failure: (notice) => {
        this.events.publish(create_session_model_request_warning({
          session_id: this.session_id,
          turn_id: active_turn.turn_id,
          notice,
        }));
      },
    });
  }

  /** 持久化 Executor Action，并同步刷新 Session metadata。 */
  private async persist_action_event(
    event: SessionActionEvent,
    options?: { publish_mutation?: boolean },
  ): Promise<void> {
    await this.messages.persist_action(event, options);
  }

  /** 为 Turn 收口领域函数投影稳定依赖。 */
  private turn_completion_options(): SessionTurnCompletionOptions {
    return {
      completions: this.completions,
      session_id: this.session_id,
      messages: this.messages,
      events: this.events,
      logger: this.logger,
      stopped_message: TURN_STOPPED_MESSAGE,
      get_hooks: this.get_hooks,
      create_call_context: this.create_call_context,
    };
  }
}
