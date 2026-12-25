/** 群会话保存公开事件和成员私有会话的绑定。按批发布，只有成员订阅能决定自己是否响应。 */
import { run_subscription, map_subscriptions } from "../Subscription.js";
import { accepts_messages } from "./MemberSubscription.js";
import { group_input, member_query } from "./GroupInput.js";
import { member_recovery, type GroupMemberRecovery } from "./GroupMemberRecovery.js";
import { group_message_id, GroupReplyPreview, public_group_message } from "./GroupPublicMessage.js";
import type { AgentSessionTurnResult } from "@/types/sdk/AgentSessionTurn.js";
import { nanoid } from "nanoid";
import { createHash } from "node:crypto";
import type { Agent } from "@/agent/Agent.js";
import type { AgentSession } from "@/types/agent/SessionActor.js";
import type { GroupMessage } from "@/types/group/Group.js";
import type { GroupMemberRuntime, GroupEventSubscriber, GroupEventUnsubscribe, GroupPromptInput, GroupPromptResult, GroupSessionContract } from "@/types/group/GroupSession.js";
import type { WorkspaceRuntime, RespondSessionInteractionInput } from "@downcity/type";
import { SESSION_TYPE_CHAT, SESSION_KIND_GROUP, normalize_session_descriptor } from "@downcity/type";
import type { GroupSessionHistoryMeta, GroupSessionDataStore } from "@/types/group/GroupSessionStore.js";
import { normalize_session_title } from "@/session/storage/Metadata.js";
import { create_runtime_prompt_actor } from "@/types/sdk/SessionPromptActor.js";
import { membership_checkpoint } from "@/group/MembershipCheckpoint.js";
const max_dispatch_rounds = 32;
/** GroupSession 的创建依赖。 */
export interface GroupSessionOptions {
  /** 当前群聊上下文的稳定标识。 */
  readonly id: string;
  /** 所属 Group 的稳定标识。 */
  readonly group_id: string;
  /** Group 展示名称。 */
  readonly group_name: string;
  /** Group 协作说明。 */
  readonly instruction?: string;
  /** Group 成员。 */
  readonly members: readonly Agent[];
  /** Group 为成员执行提供的共享 Workspace。 */
  readonly workspace?: WorkspaceRuntime;
}
/** Group 的一个独立群聊上下文。 */
export class GroupSession implements GroupSessionContract {
  readonly id: string;
  readonly group_id: string;
  readonly workspace_id?: string;
  private group_name: string;
  private instruction?: string;
  private members: readonly Agent[];
  private delivery?: GroupSessionHistoryMeta["delivery"];
  /** 每名成员至多保留其最近一次可恢复的失败。 */
  private readonly recoveries = new Map<string, GroupMemberRecovery>();
  private readonly previews = new Map<string, GroupReplyPreview>();
  private readonly in_flight = new Set<AgentSession>();
  private visible_from: Record<string, number> = {};
  private deciding?: AbortController;
  private readonly workspace?: WorkspaceRuntime;
  private readonly messages_by_id: GroupMessage[] = [];
  private readonly subscribers = new Set<GroupEventSubscriber>();
  private readonly member_sessions = new Map<string, AgentSession>();
  private readonly member_session_ids = new Map<string, string>();
  private readonly member_session_promises = new Map<string, Promise<AgentSession>>();
  private readonly member_session_unsubscribes = new Map<string, () => void>();
  private readonly interaction_sessions = new Map<string, AgentSession>();
  private readonly member_running_counts = new Map<string, number>();
  private readonly pending_message_ids = new Set<string>();
  /** 仍在 pending 中但已交给成员的触发消息，供历史页恢复阅读状态。 */
  private readonly dispatched_pending_message_ids = new Set<string>();
  /** 成员生成或等待输入都算忙；恢复后的 Session 也由 runtime 事件维护。 */
  private readonly busy_member_ids = new Set<string>();
  /** 从成员准备到整轮完成始终持有，覆盖运行态空隙与审批等待。 */
  private member_round_active = false;
  private store?: GroupSessionDataStore;
  /** 串行分配追加序号、落盘并发布，覆盖并行成员同时完成的情况。 */
  private message_append_chain: Promise<void> = Promise.resolve();
  private dispatch_loop_promise: Promise<void> | null = null;
  private stop_promise: Promise<void> | null = null;
  private input_revision = 0;
  private stop_requested = false;
  private disposed = false;
  private state_mutation_chain: Promise<void> = Promise.resolve();
  private metadata_mutation_chain: Promise<void> = Promise.resolve();
  constructor(options: GroupSessionOptions) {
    this.id = String(options.id || "").trim();
    this.group_id = String(options.group_id || "").trim();
    if (!this.id) throw new Error("GroupSession requires a non-empty id");
    if (!this.group_id) throw new Error("GroupSession requires a non-empty group_id");
    this.group_name = options.group_name;
    this.instruction = options.instruction;
    this.members = options.members;
    this.workspace = options.workspace;
    this.workspace_id = options.workspace?.id;
  }

  /** 恢复共享消息、成员 Session 和未消费批次，再唤醒唯一循环。 */
  async initialize(store: GroupSessionDataStore): Promise<this> {
    if (this.store && this.store !== store) {
      throw new Error(`GroupSession "${this.id}" is already initialized with another Store`);
    }
    if (this.store === store) return this;
    this.store = store;
    await store.initialize();
    const metadata = await store.read_metadata();
    if (metadata.group_id !== this.group_id) {
      throw new Error(`GroupSession "${this.id}" belongs to another Group`);
    }
    const requested_workspace_id = this.workspace?.id;
    if (metadata.workspace_id && metadata.workspace_id !== requested_workspace_id) {
      throw new Error(`GroupSession "${this.id}" requires Workspace "${metadata.workspace_id}"`);
    }
    if (!metadata.workspace_id && requested_workspace_id) {
      await store.update_metadata({ workspace_id: requested_workspace_id });
    }
    const records = await store.list_messages();
    this.messages_by_id.push(...records.map((record, index) => public_group_message(this.id, {
      ...record, sequence: index + 1,
      ...(record.failure ? { failure: { ...record.failure, retryable: false } } : {}),
    }, record.body?.revision)));
    const message_ids = new Set(this.messages_by_id.map((message) => message.id));
    for (const message_id of metadata.pending_message_ids || []) {
      if (message_ids.has(message_id)) this.pending_message_ids.add(message_id);
    }
    for (const message_id of metadata.dispatched_pending_message_ids ?? []) {
      if (this.pending_message_ids.has(message_id)) this.dispatched_pending_message_ids.add(message_id);
    }
    const ids = this.members.map(agent => agent.id);
    const checkpoint = membership_checkpoint(metadata, ids, ids, this.messages_by_id.length);
    this.visible_from = checkpoint.member_visible_from;
    if (!metadata.member_visible_from || JSON.stringify(metadata.member_visible_from) !== JSON.stringify(this.visible_from)) {
      await store.update_metadata(checkpoint);
    }
    const { member_session_ids } = checkpoint;
    const valid_member_session_ids: Record<string, string> = {};
    for (const [agent_id, session_id] of Object.entries(member_session_ids)) {
      const member = this.get_member(agent_id);
      if (!member) continue;
      try {
        const session = await member.sessions.get(session_id, SESSION_TYPE_CHAT, {
          ...(this.workspace ? { workspace: this.workspace } : {}),
        });
        this.assert_member_session_descriptor(session);
        this.member_sessions.set(agent_id, session);
        this.member_session_ids.set(agent_id, session.id);
        this.subscribe_member_session(agent_id, session);
        const status = await session.status();
        if (status.state === "running" || status.state === "waiting_input") this.busy_member_ids.add(agent_id);
        this.set_member_running(agent_id, status.state === "running");
        valid_member_session_ids[agent_id] = session.id;
      } catch {
        // 成员已被删除或 Session 不再匹配时清理映射，继续恢复共享对话。
      }
    }
    if (Object.keys(valid_member_session_ids).length !== Object.keys(member_session_ids).length) {
      await store.update_metadata({ member_session_ids: valid_member_session_ids });
    }
    if (metadata.delivery) {
      const { dispatch_id, input_ids, member_ids } = metadata.delivery;
      const consumed = this.messages_by_id.filter(item => input_ids.includes(item.id));
      const outputs = this.messages_by_id.filter(item => item.dispatch_id === dispatch_id && !item.failure && item.sender_type === "agent");
      const failures = this.messages_by_id.filter(item => item.dispatch_id === dispatch_id && item.failure);
      const uncertain = member_ids.filter(id => !outputs.some(item => item.sender_id === id)
        && !failures.some(item => item.failure?.agent_id === id));
      if (uncertain.length && consumed.length) {
        await this.append_dispatch_failure(consumed[0]!, `以下成员的执行结果尚未确认，已暂停，未重复投递：${uncertain.join("、")}`);
      }
      await this.complete_dispatch_batch(consumed, uncertain.length || failures.length ? [] : outputs);
    }
    if (this.members.length && this.pending_message_ids.size > 0) this.request_dispatch();
    return this;
  }

  /** 热更新群定义。使旧判断失效但不取消已开始的发言；保留在群成员的会话及审批。 */
  async update_definition(input: {
    /** 当前群的显示名称。 */
    name: string;
    /** 新的群协作说明，未提供则清空。 */
    instruction?: string;
    /** 已验证的全量最新名单。 */
    members: readonly Agent[];
  }): Promise<void> {
    await this.run_state_mutation(async () => {
      if (!this.store || this.disposed) throw new Error("GroupSession is unavailable");
      const next_ids = input.members.map(member => member.id);
      const removed = this.members.filter(member => !next_ids.includes(member.id));
      this.input_revision += 1;
      this.deciding?.abort();
      await Promise.allSettled(this.member_session_promises.values());
      await this.message_append_chain;
      const checkpoint = membership_checkpoint({ member_visible_from: this.visible_from,
        member_session_ids: Object.fromEntries(this.member_session_ids) },
        this.members.map(member => member.id), next_ids, this.messages_by_id.length);
      await this.store.update_metadata(checkpoint);
      this.visible_from = checkpoint.member_visible_from;
      this.group_name = input.name;
      this.instruction = input.instruction;
      this.members = input.members;
      for (const { id } of removed) {
        this.recoveries.delete(id);
        this.previews.get(id)?.close();
        this.member_session_ids.delete(id);
        this.member_sessions.delete(id);
        this.busy_member_ids.delete(id);
        this.member_running_counts.delete(id);
        if (!this.member_round_active) this.detach_member(id);
      }
    });
  }

  /** 在途成员可以继续提交自己的审批结果，当前轮收口后再释放订阅。 */
  private detach_member(id: string): void {
    this.member_session_unsubscribes.get(id)?.();
    this.member_session_unsubscribes.delete(id);
    this.busy_member_ids.delete(id);
    this.member_running_counts.delete(id);
  }

  /** 保存用户消息并唤醒循环；同步使尚未执行的旧判断失效。 */
  async prompt(input: GroupPromptInput): Promise<GroupPromptResult> {
    this.assert_available();
    if (!this.members.length) throw new Error("Add a Group member before sending messages");
    const { text, parts, input_digest } = group_input(input.query);
    if (!text) throw new Error("group_session.prompt requires a non-empty query");
    const mentions = input.mentions?.map(({ agent_id, name }) => ({ agent_id, name })) ?? [];
    if (mentions.some(item => typeof item.agent_id !== "string" || !item.agent_id.trim()
      || typeof item.name !== "string" || !item.name.trim())) throw new Error("Invalid Group mention");
    const matches = (message: GroupMessage) => message.text === text && message.input_digest === input_digest
      && JSON.stringify(message.mentions ?? []) === JSON.stringify(mentions);
    const turn_id = input.request_id
      ? `group-request:${createHash("sha256").update(this.id).update("\u0000").update(input.request_id).digest("hex")}`
      : `group-turn-${nanoid(12)}`;
    const existing = this.messages_by_id.find(message => message.sender_type === "user" && message.turn_id === turn_id);
    if (existing) {
      if (!matches(existing)) throw new Error("group_request_input_mismatch");
      return { turn_id, success: true, message_count: this.messages_by_id.length };
    }
    // 必须在首个 await 前记录到达时状态；等决策开始时，上一轮可能已经结束。
    this.input_revision += 1;
    this.deciding?.abort();
    const revision = this.input_revision;
    let accepted = false;
    let stop_command = false;
    try {
      await this.run_state_mutation(async () => {
        // 并发重试也在写入串行边界内复核；已接收的请求不再次调度。
        const duplicate = this.messages_by_id.find(message => message.sender_type === "user" && message.turn_id === turn_id);
        if (duplicate) {
          if (!matches(duplicate)) throw new Error("group_request_input_mismatch");
          accepted = true;
          return;
        }
        for (const part of parts ?? []) {
          if (part.type !== "file") continue;
          if (!this.store?.save_attachment) throw new Error("Group attachments unavailable");
          part.url = await this.store.save_attachment(part);
        }
        const message = await this.append_message({ sender_type: "user", sender_id: "user", text, turn_id,
          ...(input_digest ? { input_digest } : {}), ...(mentions.length ? { mentions } : {}) }, group_message_id(), 1, parts);
        accepted = true;
        stop_command = /^(?:停止|停|停下|停止讨论|停止执行|stop)[。！!.\s]*$/i.test(text);
        this.pending_message_ids.add(message.id);
        await this.persist_dispatch_checkpoint();
      });
      if (stop_command && revision === this.input_revision) await this.stop();
      else this.request_dispatch();
    } catch (reason) {
      if (!accepted) throw reason;
      // 已落盘输入不可撤销；后续检查点或调度失败属于执行失败，不能诱导用户重复提交。
      this.publish_status(turn_id, "failed");
    }
    return { turn_id, success: true, message_count: this.messages_by_id.length };
  }

  /** 修改当前 GroupSession 的 canonical 用户可见标题。 */
  async rename(input: string): Promise<string> {
    this.assert_available();
    const title = normalize_session_title(input);
    if (!title) throw new Error("group_session.rename requires a non-empty title");
    if (!this.store) throw new Error(`GroupSession "${this.id}" is not initialized`);
    const updated_at = Date.now();
    const changed = await this.run_metadata_mutation(async () => {
      if (!this.store) return false;
      const metadata = await this.store.read_metadata();
      if (normalize_session_title(metadata.title) === title) return false;
      await this.store.update_metadata({ title, updated_at });
      return true;
    });
    if (changed) this.publish_event({ type: "title", title });
    return title;
  }

  /** 读取共享消息快照。 */
  async messages(): Promise<readonly GroupMessage[]> {
    return structuredClone(this.messages_by_id.map(message => {
      if (!message.failure?.retryable || this.can_retry_member(message.id)) return message;
      return public_group_message(this.id, { ...message, failure: { ...message.failure, retryable: false } }, message.body?.revision);
    }));
  }

  /** 订阅未来共享消息。 */
  subscribe(subscriber: GroupEventSubscriber): GroupEventUnsubscribe {
    this.assert_available();
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  /** 将用户响应交给持有对应 Interaction 的成员 Session。 */
  async respond_interaction(input: RespondSessionInteractionInput): Promise<void> {
    const session = this.interaction_sessions.get(input.interaction_id);
    if (!session) throw new Error(`Group interaction not found: ${input.interaction_id}`);
    await session.respond(input);
    this.interaction_sessions.delete(input.interaction_id);
  }

  /** 受信客户端把私密回答直接提交到实际持有 Interaction 的成员 Session。 */
  async submit_private_question(input: RespondSessionInteractionInput): Promise<void> {
    const session = this.interaction_sessions.get(input.interaction_id);
    if (!session) throw new Error(`Group interaction not found: ${input.interaction_id}`);
    await session.submit_private_question(input);
    this.interaction_sessions.delete(input.interaction_id);
  }

  /** 读取成员运行态快照。 */
  private member_statuses(): readonly GroupMemberRuntime[] {
    return this.members.map((member) => ({
      agent_id: member.id,
      running: (this.member_running_counts.get(member.id) || 0) > 0,
    }));
  }

  /** 停止唯一循环和成员执行，保留已保存消息并清空未消费批次。 */
  async stop(): Promise<void> {
    if (this.disposed) return;
    if (this.stop_promise) return await this.stop_promise;
    this.stop_requested = true;
    this.recoveries.clear();
    for (const preview of this.previews.values()) preview.close();
    this.publish_status(undefined, "stopped");
    this.stop_promise = this.stop_dispatch();
    try {
      await this.stop_promise;
    } finally {
      this.stop_promise = null;
      this.stop_requested = false;
    }
  }

  /** 等待已接受输入落盘、取消正在执行的工作，再提交空检查点。 */
  private async stop_dispatch(): Promise<void> {
    this.deciding?.abort();
    await Promise.allSettled([
      ...[...new Set([...this.member_sessions.values(), ...this.interaction_sessions.values(), ...this.in_flight])].map(session => session.stop()),
    ]);
    await this.state_mutation_chain;
    if (this.dispatch_loop_promise) await this.dispatch_loop_promise.catch(() => undefined);
    this.busy_member_ids.clear();
    this.interaction_sessions.clear();
    await this.run_state_mutation(async () => {
      this.pending_message_ids.clear();
      this.delivery = undefined;
      await this.persist_dispatch_checkpoint();
    });
  }

  /** 释放当前上下文及其成员 Session 引用。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    await this.stop();
    this.deciding?.abort();
    this.disposed = true;
    this.subscribers.clear();
    for (const unsubscribe of this.member_session_unsubscribes.values()) unsubscribe();
    this.member_session_unsubscribes.clear();
    this.interaction_sessions.clear();
    this.member_sessions.clear();
    this.member_session_promises.clear();
    this.member_running_counts.clear();
    this.busy_member_ids.clear();
    this.pending_message_ids.clear();
  }

  /** 唯一调度循环的入口；输入落盘或恢复只唤醒此处，不创建独立用户执行链。 */
  private request_dispatch(): void {
    if (this.stop_requested || this.disposed || this.dispatch_loop_promise) return;
    const loop = this.run_dispatch_loop();
    this.dispatch_loop_promise = loop;
    void loop.then(() => {
      this.dispatch_loop_promise = null;
      if (this.members.length && this.pending_message_ids.size > 0) this.request_dispatch();
    }, () => {
      // 基础存储错误保留检查点，等待显式新输入或重启重试，避免后台无限重试。
      this.dispatch_loop_promise = null;
      if (!this.stop_requested && !this.disposed) this.publish_status(undefined, "failed");
    });
  }

  /** 整轮收齐后处理新增批次；决策时有新输入则保留批次并重新判断。 */
  private async run_dispatch_loop(): Promise<void> {
    let round_count = 0;
    const repeated_paths = new Set<string>();
    while (!this.stop_requested && !this.disposed) {
      await this.state_mutation_chain;
      if (this.stop_requested || this.disposed) return;
      const revision = this.input_revision;
      const context_messages = [...this.messages_by_id];
      const pending_messages = context_messages.filter((message) => this.pending_message_ids.has(message.id));
      // 用户在成员执行期间发来新消息时，优先把该请求作为本轮焦点。
      const message = pending_messages.filter((item) => item.sender_type === "user").at(-1)
        ?? pending_messages.at(-1);
      if (!message) {
        this.publish_status(undefined, "idle");
        return;
      }
      const has_user_input = pending_messages.some((item) => item.sender_type === "user");
      if (has_user_input) {
        round_count = 0;
        repeated_paths.clear();
      }
      const turn_id = context_messages.filter(item => item.sender_type === "user").at(-1)?.turn_id;
      this.publish_status(turn_id, "dispatching", { message_id: message.id });
      try {
        const controller = new AbortController();
        this.deciding = controller;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
        const members = this.members;
        const pending = new Set(pending_messages.map(item => item.id));
        const accepted = await map_subscriptions(members, agent => accepts_messages(agent,
          context_messages.slice(this.visible_from[agent.id] ?? 0), pending, this.group_name, this.instruction, signal));
        this.deciding = undefined;
        await this.state_mutation_chain;
        if (this.stop_requested || this.disposed) return;
        if (controller.signal.aborted || revision !== this.input_revision) continue;
        const targets = members.filter((_, index) => accepted[index]);
        const member_ids = targets.map(agent => agent.id);
        const path = JSON.stringify([member_ids, pending_messages.map(item => [item.sender_id, item.text])]);
        if (!targets.length || repeated_paths.has(path) || round_count >= max_dispatch_rounds) {
          await this.complete_dispatch_batch(pending_messages, []);
          continue;
        }
        repeated_paths.add(path);
        round_count++;
        this.member_round_active = true;
        try {
          const dispatch_id = nanoid();
          this.delivery = { dispatch_id, input_ids: [...pending], member_ids };
          await this.run_state_mutation(() => this.persist_dispatch_checkpoint());
          if (this.stop_requested || this.disposed) return;
          if (revision !== this.input_revision) {
            this.delivery = undefined;
            await this.run_state_mutation(() => this.persist_dispatch_checkpoint());
            continue;
          }
          const outputs = await this.run_dispatch_round(targets, message, context_messages, pending_messages, turn_id, dispatch_id);
          if (this.stop_requested || this.disposed) return;
          await this.complete_dispatch_batch(pending_messages, outputs);
        } finally {
          for (const preview of this.previews.values()) preview.close();
          this.previews.clear();
          this.in_flight.clear();
          this.member_round_active = false;
          for (const id of this.member_session_unsubscribes.keys()) if (!this.get_member(id)) this.detach_member(id);
        }
      } catch {
        if (this.stop_requested || this.disposed) return;
        if (revision !== this.input_revision && !this.delivery) continue;
        await this.append_dispatch_failure(message, "群聊消息投递失败，请稍后再试。");
        await this.complete_dispatch_batch(pending_messages, []);
        this.publish_status(turn_id, "failed");
        if (this.pending_message_ids.size === 0) return;
      }
    }
  }

  /** 原子交接本轮输入和整轮输出，保留执行期间新增的用户消息。 */
  private async complete_dispatch_batch(
    consumed_messages: readonly GroupMessage[],
    outputs: readonly GroupMessage[],
  ): Promise<void> {
    await this.run_state_mutation(async () => {
      this.delivery = undefined;
      for (const message of consumed_messages) {
        this.pending_message_ids.delete(message.id);
      }
      for (const message of outputs) this.pending_message_ids.add(message.id);
      await this.persist_dispatch_checkpoint();
    });
  }

  /** 并发上限同时覆盖会话初始化、附件投递和实际生成。 */
  private async run_dispatch_round(
    targets: readonly Agent[],
    message: GroupMessage,
    context_messages: readonly GroupMessage[],
    pending_messages: readonly GroupMessage[],
    turn_id?: string,
    dispatch_id?: string,
  ): Promise<GroupMessage[]> {
    const delivered: string[] = [];
    const results = await map_subscriptions(targets, async agent => {
      const current = () => !this.stop_requested && !this.disposed && this.get_member(agent.id) === agent;
      if (!current()) return null;
      const preview = new GroupReplyPreview(this.group_id, this.id, agent.id, turn_id, event => this.publish_event(event));
      this.previews.set(agent.id, preview);
      this.recoveries.delete(agent.id);
      let session: AgentSession | undefined;
      let result: AgentSessionTurnResult | undefined;
      try {
        const turn = await run_subscription(message, {
          current,
          target: () => this.ensure_member_session(agent),
          execute: async (event, target) => {
            session = target;
            return this.prepare_member_delivery(agent, target, event, context_messages, pending_messages, preview);
          },
        });
        delivered.push(agent.id);
        if (delivered.length === 1) {
          this.dispatched_pending_message_ids.add(message.id);
          await this.store?.update_metadata({ dispatched_pending_message_ids: [...this.dispatched_pending_message_ids] }).catch(() => undefined);
        }
        this.publish_status(turn_id, "dispatched", { message_id: message.id, dispatched_member_ids: [...delivered] });
        result = await turn.finished;
      } catch { /* 下方只发布统一错误，不公开内部异常。 */ }
      return this.finish_member(agent, message, preview, session, result, turn_id, dispatch_id);
    });
    return results.filter((item): item is GroupMessage => !!item);
  }

  /** 将本轮冻结的上下文提交给成员 Session。 */
  private async prepare_member_delivery(
    agent: Agent,
    session: AgentSession,
    message: GroupMessage,
    context_messages: readonly GroupMessage[],
    pending_messages: readonly GroupMessage[],
    preview: GroupReplyPreview,
  ): Promise<Awaited<ReturnType<AgentSession["prompt"]>>> {
    if (this.get_member(agent.id) !== agent || this.member_sessions.get(agent.id) !== session) {
      throw new Error("Member no longer available for this delivery");
    }
    const start = this.visible_from[agent.id] ?? 0;
    context_messages = context_messages.slice(start);
    const visible = new Set(context_messages.map(item => item.id));
    pending_messages = pending_messages.filter(item => visible.has(item.id));
    if (!visible.has(message.id)) throw new Error("Message predates Group membership");
    this.assert_available();
    const query = await member_query(this.build_member_context(agent, message, context_messages, pending_messages),
      context_messages, pending_messages, this.store!);
    this.assert_available();
    if (this.member_sessions.get(agent.id) !== session || this.get_member(agent.id) !== agent) throw new Error("Group membership changed");
    this.in_flight.add(session);
    return await session.prompt({ on_public_text: text => preview.update(text), actor: create_runtime_prompt_actor({ namespace: "group", object_id: JSON.stringify([this.group_id, this.id]) }), query });
  }

  /** 终态只使用已确认的公开正文或固定错误文案；私有错误仅用于匹配恢复点。 */
  private async finish_member(
    agent: Agent, message: GroupMessage, preview: GroupReplyPreview,
    session?: AgentSession, result?: AgentSessionTurnResult, turn_id?: string,
    dispatch_id?: string, retry_of?: string,
  ): Promise<GroupMessage | null> {
    const revision = preview.seal();
    const envelope = { sender_type: "agent" as const, sender_id: agent.id, reply_to: message.id,
      turn_id, dispatch_id, retry_of };
    try {
      const recovery = session && result && !result.success
        ? await member_recovery(preview.id, agent.id, session, result.turn_id) : undefined;
      if (this.stop_requested || this.disposed || this.get_member(agent.id) !== agent
        || (session && this.member_sessions.get(agent.id) !== session)) return null;
      const text = result?.success ? preview.final_text(result.text ?? "") : "";
      if (text) {
        return await this.append_message({ ...envelope, text }, preview.id, revision);
      }
      if (recovery) this.recoveries.set(agent.id, recovery);
      await this.append_message({ ...envelope, sender_type: "system", sender_id: "system", text: "成员回复失败。",
        failure: { agent_id: agent.id, retryable: !!recovery } }, preview.id, revision);
      return null;
    } catch (error) {
      this.recoveries.delete(agent.id);
      throw error;
    } finally {
      preview.close();
    }
  }

  /** 记录真实调度失败，输入更新导致的取消不会进入此处。 */
  private async append_dispatch_failure(message: GroupMessage, error: unknown): Promise<void> {
    if (this.stop_requested || this.disposed) return;
    await this.append_message({
      sender_type: "system",
      sender_id: "system",
      text: error instanceof Error ? error.message : String(error),
      reply_to: message.id,
    });
  }

  /** 只查询当前实例的恢复点，历史记录本身不授予执行权。 */
  can_retry_member(message_id: string): boolean {
    return !this.disposed && !this.stop_requested && [...this.recoveries.values()].some(item =>
      item.failure_id === message_id && this.member_sessions.get(item.agent_id) === item.session);
  }

  /** 同步占用调度槽；后续用户输入照常入队，在单步恢复完成后处理。 */
  async retry_member(message_id: string): Promise<void> {
    const failure = this.messages_by_id.find(item => item.id === message_id);
    const recovery = failure?.failure && this.recoveries.get(failure.failure.agent_id);
    const agent = recovery && this.get_member(recovery.agent_id);
    const message = this.messages_by_id.find(item => item.id === failure?.reply_to);
    if (!failure || !recovery || !agent || !message || !this.can_retry_member(message_id)
      || this.dispatch_loop_promise || this.pending_message_ids.size || this.member_round_active
      || (message.sequence ?? 0) <= (this.visible_from[agent.id] ?? 0)) throw new Error("group_retry_unavailable");
    this.recoveries.delete(agent.id);
    this.member_round_active = true;
    this.in_flight.add(recovery.session);
    const task = Promise.resolve().then(async () => {
      this.publish_status(failure.turn_id, "executing");
      const current = await member_recovery(message_id, agent.id, recovery.session, recovery.turn_id);
      if (!current || current.binding.message_id !== recovery.binding.message_id
        || current.binding.error_part_id !== recovery.binding.error_part_id || this.disposed || this.stop_requested
        || this.member_sessions.get(agent.id) !== recovery.session || this.get_member(agent.id) !== agent) {
        throw new Error("group_retry_unavailable");
      }
      const replay = await recovery.session.retry_model_step(recovery.binding);
      if (!replay.accepted) throw new Error("group_retry_unavailable");
      const preview = new GroupReplyPreview(this.group_id, this.id, agent.id, failure.turn_id, event => this.publish_event(event));
      const reply = await this.finish_member(agent, message, preview, recovery.session, replay.result, failure.turn_id, undefined, message_id);
      if (reply) await this.complete_dispatch_batch([], [reply]);
    });
    this.dispatch_loop_promise = task;
    try { await task; }
    catch { throw new Error("group_retry_unavailable"); }
    finally {
      this.in_flight.delete(recovery.session);
      this.member_round_active = false;
      if (!this.get_member(agent.id)) this.detach_member(agent.id);
      this.dispatch_loop_promise = null;
      if (!this.stop_requested && !this.disposed) {
        this.publish_status(failure.turn_id, "idle");
        if (this.pending_message_ids.size) this.request_dispatch();
      }
    }
  }

  /** 获取或创建一个成员专属的 AgentSession。 */
  private async ensure_member_session(agent: Agent): Promise<AgentSession> {
    const session = this.member_sessions.get(agent.id);
    if (session) return session;
    let create_promise = this.member_session_promises.get(agent.id);
    if (!create_promise) {
      create_promise = this.create_member_session(agent);
      this.member_session_promises.set(agent.id, create_promise);
    }
    try {
      return await create_promise;
    } finally {
      if (this.member_session_promises.get(agent.id) === create_promise) this.member_session_promises.delete(agent.id);
    }
  }

  /** 创建并登记一个成员专属的 AgentSession。 */
  private async create_member_session(agent: Agent): Promise<AgentSession> {
    const session = await agent.sessions.create({
      ...(this.workspace ? { workspace: this.workspace } : {}),
      ...normalize_session_descriptor({
        type: SESSION_TYPE_CHAT,
        kind: SESSION_KIND_GROUP,
        group_id: this.group_id,
        group_session_id: this.id,
      }),
    });
    this.member_sessions.set(agent.id, session);
    this.member_session_ids.set(agent.id, session.id);
    this.subscribe_member_session(agent.id, session);
    if (!this.store) throw new Error(`GroupSession "${this.id}" is not initialized`);
    await this.store.update_metadata({ member_session_ids: Object.fromEntries(this.member_session_ids) });
    return session;
  }

  /** 校验恢复的成员 Session 确实属于当前 GroupSession。 */
  private assert_member_session_descriptor(session: AgentSession): void {
    if (session.kind !== SESSION_KIND_GROUP || session.group_id !== this.group_id || session.group_session_id !== this.id) {
      throw new Error(`Agent Session "${session.id}" does not belong to GroupSession "${this.id}"`);
    }
  }

  /** 转发成员的审批和问答请求，等待状态仍属于本轮执行。 */
  private subscribe_member_session(agent_id: string, session: AgentSession): void {
    this.member_session_unsubscribes.get(agent_id)?.();
    this.member_session_unsubscribes.set(agent_id, session.subscribe((mutation) => {
      if (mutation.variant === "session" && mutation.type === "runtime") {
        if (mutation.state === "running" || mutation.state === "waiting_input") this.busy_member_ids.add(agent_id);
        else this.busy_member_ids.delete(agent_id);
        this.set_member_running(agent_id, mutation.state === "running", mutation.active_turn_id);
      }
      if (mutation.variant !== "part" || mutation.type !== "tool") return;
      for (const interaction of mutation.part.interactions ?? []) {
        const registered = this.interaction_sessions.has(interaction.interaction_id);
        if (interaction.status === "pending" && !registered) {
          this.interaction_sessions.set(interaction.interaction_id, session);
          this.publish_event({ type: "interaction", agent_id, request: interaction.request });
        } else if (interaction.status !== "pending" && registered) {
          this.interaction_sessions.delete(interaction.interaction_id);
        }
      }
    }));
  }

  /** 为所有本轮成员使用同一份对话快照，执行中收到的输入留给下一轮。 */
  private build_member_context(
    agent: Agent,
    message: GroupMessage,
    context_messages: readonly GroupMessage[],
    pending_messages: readonly GroupMessage[],
  ): string {
    const pending_ids = new Set(pending_messages.map((item) => item.id));
    const latest_user_message = context_messages.filter((item) => item.sender_type === "user").at(-1);
    const format_message = (item: GroupMessage): string => `${item.sender_type === "user" ? "User" : item.sender_type === "agent" ? item.sender_id : "System"}: ${item.text}`;
    const history = context_messages.filter((item) => !pending_ids.has(item.id))
      .map(format_message).join("\n");
    return [
      `Group: ${this.group_name}`,
      this.instruction ? `Group objective: ${this.instruction}` : "",
      `Your identity: ${agent.name} (${agent.id})`,
      ...(agent.role?.length ? [`Your roles: ${agent.role.join(", ")}`] : []),
      `Your description: ${agent.description || "（未提供）"}`,
      "Group members (only these Agents belong to this Group):",
      ...this.members.map((member) => `- ${member.name} (${member.id})${member.role?.length ? ` [${member.role.join(", ")}]` : ""}: ${member.description || "（未提供）"}`),
      `Trigger: ${pending_messages.some((item) => item.sender_type === "user") ? "user" : "auto"}`,
      "Latest user request:",
      latest_user_message ? format_message(latest_user_message) : "（无）",
      "New messages for this round:",
      ...pending_messages.map(format_message),
      "Earlier conversation:",
      history || "（无）",
      "Current message:",
      format_message(message),
      "Response constraints:",
      `- 只代表成员 ${agent.id} 自己发言。`,
      "- 最新用户请求优先于群聊长期目标；先直接回应当前问题，避免重复已有回复。",
      "- 无 @ 的群内提问默认面向全群；你俩、继续、再来一次继承最近相关对话的参与者。用户本轮要求继续时，不把上一轮已完成当作本轮已完成。问候、闲聊和游戏也可以简短回应，不要求新增知识。",
      "- 问候、确认在线或询问角色时简短回应；这些消息不授权检查目录、创建文档、写代码或启动开发。",
      "- 按本次已有分工只做当前轮的部分，先读前文；讨论中可以自行提出具体反例、补充或提出明确建议。不重复观点，不为了接话而反对。讨论不授权执行新工作。",
      "- 群成员仅以以上名单为准；City 的全部 Agent 列表不是本群名单，不凭名单推断成员在线或执行状态。",
      "- 不把历史系统错误解释为当前消息未送达的原因；没有当前证据时不推断故障已恢复。",
      "- 只陈述自己的成果，可以使用其他成员提供的事实继续推进用户目标。",
      "- 不创建队长、裁判、领导者或协调者角色。",
    ].filter(Boolean).join("\n");
  }

  private get_member(agent_id: string): Agent | null {
    return this.members.find((member) => member.id === agent_id) || null;
  }

  /** 成员活动仅投影原 Session 阶段；等待完成句柄不代表成员仍在生成。 */
  private set_member_running(agent_id: string, running: boolean, turn_id?: string): void {
    const previous_count = this.member_running_counts.get(agent_id) || 0;
    const next_count = running ? 1 : 0;
    if (next_count === 0) this.member_running_counts.delete(agent_id);
    else this.member_running_counts.set(agent_id, next_count);
    if ((previous_count > 0) !== (next_count > 0)) this.publish_status(turn_id, this.stop_requested ? "stopped" : "executing");
  }

  /** 追加共享消息并发布事件；用户入队和整轮交接通过状态事务串行提交。 */
  private async append_message(input: Omit<GroupMessage, "id" | "group_id" | "created_at" | "sequence" | "body">, id = group_message_id(), revision = 1, parts?: import("@downcity/type").SessionModelUserContent[]): Promise<GroupMessage> {
    const append = async () => {
      const message = public_group_message(this.id, { ...input, id, group_id: this.group_id,
        sequence: this.messages_by_id.length + 1, created_at: Date.now() }, revision, parts);
      if (!this.store) throw new Error(`GroupSession "${this.id}" is not initialized`);
      await this.store.append_message(message);
      this.messages_by_id.push(message);
      this.publish_event({ type: "message", message: structuredClone(message) });
      return message;
    };
    const task = this.message_append_chain.then(append, append);
    this.message_append_chain = task.then(() => undefined, () => undefined);
    return await task;
  }

  /** 串行提交输入与整轮交接，防止新用户消息被旧批次清理覆盖。 */
  private async run_state_mutation<T>(mutation: () => Promise<T>): Promise<T> {
    const task = this.state_mutation_chain.then(mutation, mutation);
    this.state_mutation_chain = task.then(() => undefined, () => undefined);
    return await task;
  }

  /** 串行提交用户的标题修改。 */
  private async run_metadata_mutation<T>(mutation: () => Promise<T>): Promise<T> {
    const task = this.metadata_mutation_chain.then(mutation, mutation);
    this.metadata_mutation_chain = task.then(() => undefined, () => undefined);
    return await task;
  }

  /** 保存尚未消费的输入；执行期间本轮输入仍在集合中，重启可重新判断。 */
  private async persist_dispatch_checkpoint(): Promise<void> {
    for (const message_id of this.dispatched_pending_message_ids) {
      if (!this.pending_message_ids.has(message_id)) this.dispatched_pending_message_ids.delete(message_id);
    }
    if (this.store) await this.store.update_metadata({
      delivery: this.delivery,
      dispatched_pending_message_ids: [...this.dispatched_pending_message_ids],
      pending_message_ids: [...this.pending_message_ids],
    });
  }

  /** 发布 Group 阶段和成员运行态。 */
  private publish_status(
    turn_id: string | undefined,
    phase: "idle" | "dispatching" | "dispatched" | "executing" | "stopped" | "failed",
    context?: { /** 触发消息 ID。 */ message_id?: string; /** 本轮参与成员 ID。 */ dispatched_member_ids?: readonly string[] },
  ): void {
    this.publish_event({
      type: "status",
      ...(turn_id ? { turn_id } : {}),
      ...(context?.message_id ? { message_id: context.message_id } : {}),
      ...(context?.dispatched_member_ids ? { dispatched_member_ids: [...context.dispatched_member_ids] } : {}),
      phase,
      members: this.member_statuses(),
    });
  }

  private publish_event(event: Parameters<GroupEventSubscriber>[0]): void {
    for (const subscriber of this.subscribers) {
      // 观察者失败不改变已经持久化的消息或调度结果。
      try { void Promise.resolve(subscriber(event)).catch(() => undefined); }
      catch { /* 同步观察者同样不能撤销 canonical 写入。 */ }
    }
  }

  private assert_available(): void {
    if (this.disposed) throw new Error(`GroupSession "${this.id}" is disposed`);
    if (this.stop_requested) throw new Error(`GroupSession "${this.id}" is stopping`);
  }
}
