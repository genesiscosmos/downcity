/**
 * GroupSession 私有调度运行器。
 *
 * 本模块只封装调度请求的串行执行、模型取消和 Turn 状态提交。共享消息、成员关系、
 * 恢复检查点与整体生命周期仍由 GroupSession 统一拥有。
 */

import { nanoid } from "nanoid";
import { select_user_dispatch_members } from "@/group/UserDispatchSelection.js";
import type {
  GroupDispatchInput,
  GroupDispatchResult,
  GroupDispatchRuntimeOptions,
  GroupDispatchTurnRecord,
} from "@/types/group/GroupDispatch.js";
import type {
  DispatchBooleanDecision,
  DispatchDecision,
  DispatchMemberDecision,
  DispatchMemberProfile,
  DispatchTrigger,
} from "@/types/group/DispatchStrategy.js";
import type { GroupSessionDataStore } from "@/types/group/GroupSessionStore.js";

/** 主动停止 Group 调度时使用的内部错误。 */
export class GroupDispatchStoppedError extends Error {
  constructor() {
    super("Group dispatch stopped");
    this.name = "GroupDispatchStoppedError";
  }
}

/** 新用户输入使本次判断失效；属于正常重新判断，不是执行失败。 */
export class GroupDispatchSupersededError extends Error {
  constructor() {
    super("Group dispatch superseded by new user input");
    this.name = "GroupDispatchSupersededError";
  }
}

/** GroupSession 私有的调度运行机制，不构成独立 Session。 */
export class GroupDispatchRuntime {
  private dispatch_strategy: GroupDispatchRuntimeOptions["dispatch_strategy"];
  private store?: GroupSessionDataStore;
  private queue_tail: Promise<void> = Promise.resolve();
  private active_abort_controller?: AbortController;
  private input_generation = 0;
  private stopping = false;
  private disposed = false;

  constructor(options: GroupDispatchRuntimeOptions) {
    this.dispatch_strategy = options.dispatch_strategy;
  }

  /** 绑定 GroupSession Store，并把进程中断留下的运行态明确收口为 stopped。 */
  async initialize(store: GroupSessionDataStore): Promise<this> {
    if (this.store && this.store !== store) {
      throw new Error("GroupDispatchRuntime is already initialized with another Store");
    }
    if (this.store === store) return this;
    this.store = store;
    const interrupted_turns = (await store.list_dispatch_turns()).filter((turn) => (
      turn.status === "queued" || turn.status === "running"
    ));
    for (const turn of interrupted_turns) {
      await store.append_dispatch_turn({
        ...turn,
        status: "stopped",
        error: "Group dispatch interrupted before recovery",
        updated_at: Date.now(),
      });
    }
    return this;
  }

  /** 按提交顺序执行一次调度，并在返回前持久化最终决定。 */
  decide(input: GroupDispatchInput): Promise<GroupDispatchResult> {
    this.assert_available();
    const store = this.require_store();
    const input_generation = this.input_generation;
    const created_at = Date.now();
    const queued_turn: GroupDispatchTurnRecord = {
      dispatch_id: `group-dispatch-${nanoid(12)}`,
      trigger: input.trigger,
      message_id: input.current_message.id,
      pending_message_ids: input.pending_messages.map((message) => message.id),
      require_response: input.trigger === "user" && input.require_response === true,
      status: "queued",
      created_at,
      updated_at: created_at,
    };
    const persist_queued = store.append_dispatch_turn(queued_turn);
    const operation = this.queue_tail.then(async () => {
      await persist_queued;
      return await this.execute_turn(input, queued_turn, input_generation);
    });
    this.queue_tail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  /** 使正在判断或尚未开始的旧上下文失效，不影响已开始的成员执行。 */
  supersede(strategy?: GroupDispatchRuntimeOptions["dispatch_strategy"]): void {
    if (strategy) this.dispatch_strategy = strategy;
    this.input_generation += 1;
    this.active_abort_controller?.abort(new GroupDispatchSupersededError());
  }

  /** 中断当前模型调用，并让尚未开始的调度 Turn 按队列顺序收口。 */
  async stop(): Promise<void> {
    if (this.disposed || this.stopping) return;
    this.stopping = true;
    this.active_abort_controller?.abort(new GroupDispatchStoppedError());
    await this.queue_tail;
    this.active_abort_controller = undefined;
    this.stopping = false;
  }

  /** 永久释放当前调度运行器。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    await this.stop();
    this.disposed = true;
    this.store = undefined;
  }

  /** 执行队首调度 Turn，确保成功、失败和停止都形成持久化终态。 */
  private async execute_turn(
    input: GroupDispatchInput,
    queued_turn: GroupDispatchTurnRecord,
    input_generation: number,
  ): Promise<GroupDispatchResult> {
    const store = this.require_store();
    if (this.stopping || this.disposed) {
      await this.persist_terminal_turn(queued_turn, "stopped", "Group dispatch stopped");
      throw new GroupDispatchStoppedError();
    }
    if (input_generation !== this.input_generation) {
      const error = new GroupDispatchSupersededError();
      await this.persist_terminal_turn(queued_turn, "superseded", error.message);
      throw error;
    }
    const abort_controller = new AbortController();
    this.active_abort_controller = abort_controller;
    await store.append_dispatch_turn({
      ...queued_turn,
      status: "running",
      updated_at: Date.now(),
    });
    try {
      abort_controller.signal.throwIfAborted();
      const strategy_decision = await this.dispatch_strategy.decide_dispatch({
        ...input,
        abort_signal: abort_controller.signal,
      });
      abort_controller.signal.throwIfAborted();
      if (this.stopping || this.disposed) throw new GroupDispatchStoppedError();
      const decision = normalize_dispatch_decision(strategy_decision, input.members, input.trigger, input.require_response === true);
      await store.append_dispatch_turn({
        ...queued_turn,
        status: "completed",
        decision,
        updated_at: Date.now(),
      });
      abort_controller.signal.throwIfAborted();
      return { dispatch_id: queued_turn.dispatch_id, decision };
    } catch (error) {
      const superseded = abort_controller.signal.reason instanceof GroupDispatchSupersededError
        ? abort_controller.signal.reason
        : error instanceof GroupDispatchSupersededError ? error : undefined;
      if (superseded && !this.stopping && !this.disposed) {
        await this.persist_terminal_turn(queued_turn, "superseded", superseded.message);
        throw superseded;
      }
      if (
        error instanceof GroupDispatchStoppedError ||
        this.stopping ||
        this.disposed ||
        abort_controller.signal.aborted
      ) {
        await this.persist_terminal_turn(queued_turn, "stopped", "Group dispatch stopped");
        throw new GroupDispatchStoppedError();
      }
      const detail = error instanceof Error ? error.message : String(error);
      await this.persist_terminal_turn(queued_turn, "failed", detail);
      throw error;
    } finally {
      if (this.active_abort_controller === abort_controller) {
        this.active_abort_controller = undefined;
      }
    }
  }

  /** 提交没有 decision 的失败或停止终态。 */
  private async persist_terminal_turn(
    turn: GroupDispatchTurnRecord,
    status: "failed" | "stopped" | "superseded",
    error: string,
  ): Promise<void> {
    await this.require_store().append_dispatch_turn({
      ...turn,
      status,
      error,
      updated_at: Date.now(),
    });
  }

  private require_store(): GroupSessionDataStore {
    if (!this.store) throw new Error("GroupDispatchRuntime is not initialized");
    return this.store;
  }

  private assert_available(): void {
    if (this.disposed) throw new Error("GroupDispatchRuntime is disposed");
    if (this.stopping) throw new Error("GroupDispatchRuntime is stopping");
  }
}

/** 在持久化和执行之前统一校验成员集合，拒绝未知或重复成员。 */
function normalize_dispatch_decision(
  decision: DispatchDecision,
  members: readonly DispatchMemberProfile[],
  trigger: DispatchTrigger,
  require_response: boolean,
): DispatchDecision {
  if (!Array.isArray(decision?.member_ids)) throw new Error("Group dispatch requires member_ids");
  if (decision.single_sufficient !== undefined && (trigger !== "user"
    || !is_valid_boolean_decision(decision.single_sufficient, true)
    || !Array.isArray(decision.member_decisions))) {
    throw new Error("Group dispatch has invalid single sufficiency decision");
  }
  const valid_member_ids = new Set(members.map((member) => member.agent_id));
  const selected_ids = new Set<string>();
  for (const member_id of decision.member_ids) {
    if (!valid_member_ids.has(member_id) || selected_ids.has(member_id)) {
      throw new Error(`Group dispatch selected unknown or duplicate member: ${member_id}`);
    }
    selected_ids.add(member_id);
  }
  if (decision.member_decisions !== undefined) {
    if (!Array.isArray(decision.member_decisions)) throw new Error("Group dispatch requires a member decision array");
    const audited_ids = new Set<string>();
    for (const member_decision of decision.member_decisions) {
      if (!valid_member_ids.has(member_decision.agent_id) || audited_ids.has(member_decision.agent_id)
        || typeof member_decision.selected !== "boolean"
        || member_decision.selected !== selected_ids.has(member_decision.agent_id)
        || member_decision.trigger !== trigger
        || !has_consistent_member_factors(member_decision)) {
        throw new Error(`Group dispatch has inconsistent member decision: ${member_decision.agent_id}`);
      }
      audited_ids.add(member_decision.agent_id);
    }
    if (audited_ids.size !== valid_member_ids.size) throw new Error("Group dispatch omitted a member decision");
    // 按配置顺序重建单人筛选与兜底，审计数组重排不能改变同分成员的选择。
    const decisions_by_id = new Map(decision.member_decisions.map((item) => [item.agent_id, item]));
    const ordered_decisions = members.map((member) => decisions_by_id.get(member.agent_id)!);
    const expected_decisions = select_user_dispatch_members(ordered_decisions, trigger === "user" && require_response,
      decision.single_sufficient !== undefined && decision.single_sufficient.true_probability > 0.5);
    for (let index = 0; index < ordered_decisions.length; index += 1) {
      const item = ordered_decisions[index]!;
      const expected = expected_decisions[index]!;
      if (item.trigger !== "user" || expected.trigger !== "user") continue;
      if ((item.idle_fallback !== undefined && item.idle_fallback !== true)
        || item.idle_fallback !== expected.idle_fallback || item.selected !== expected.selected) {
        throw new Error(`Group dispatch has inconsistent member selection: ${item.agent_id}`);
      }
    }
  }
  return {
    member_ids: [...selected_ids],
    ...(decision.hybrid ? { hybrid: decision.hybrid } : {}),
    ...(decision.member_decisions ? { member_decisions: decision.member_decisions } : {}),
    ...(decision.single_sufficient ? { single_sufficient: decision.single_sufficient } : {}),
  };
}

/** 默认审计必须能由所记因子重建选择结果，避免写入与实际执行矛盾的记录。 */
function has_consistent_member_factors(decision: DispatchMemberDecision): boolean {
  if (decision.trigger === "auto") {
    return is_valid_boolean_decision(decision.continuation, false)
      && decision.selected === decision.continuation.value;
  }
  return is_valid_boolean_decision(decision.relevance, true)
    && is_valid_boolean_decision(decision.response_need, true);
}

/** 同时验证原始结论、置信度和还原概率；用户因子不接受缺失置信度。 */
function is_valid_boolean_decision(decision: DispatchBooleanDecision | undefined, probability_required: boolean): boolean {
  if (!decision || typeof decision.value !== "boolean") return false;
  if (decision.probability === undefined) {
    return !probability_required && decision.true_probability === undefined;
  }
  return Number.isFinite(decision.probability) && decision.probability >= 0 && decision.probability <= 1
    && decision.true_probability === (decision.value ? decision.probability : 1 - decision.probability);
}
