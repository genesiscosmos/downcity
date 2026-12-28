/**
 * SessionMessages：Session Message 的唯一领域入口。
 *
 * 完整 Message 与 Assistant 草稿先持久化，成功后再发布实时 Mutation。
 * 同一 Assistant Message 的流式、审批与关闭操作共享一条写队列，保证 revision
 * 从最新快照严格递增。
 */

import { generate_id } from "@/utils/Id.js";
import { handoff_interrupted, is_program_handoff } from "@/session/loop/SessionProgram.js";
import { prepare_session_prompt_input, type PrepareSessionPromptInputInput } from "./SessionRuntimeInput.js";
import type { SessionAgentInputPart, SessionInputContent, JsonObject, ListSessionMessagesInput, SessionActionStatus, SessionAgentActionPart, SessionAgentErrorPart, SessionAgentInteraction, SessionAgentMessage, SessionMessage, SessionMessagePage, SessionUserMessage, SessionUserMessagePart, SessionInteractionCloseInput, SessionInteractionRequest, SessionInteractionResponse, SessionActionEvent } from "@downcity/type";
import { assert_tool_terminal } from "@/model/results/ResultReference.js";
import { fail_tool } from "@/model/results/ToolTerminal.js";
import { SessionAgentMessageWriter } from "@/session/messages/SessionAgentMessageWriter.js";
import { SessionAgentMessageState } from "@/session/messages/SessionAgentMessageState.js";
import { has_assistant_result_content, normalize_session_user_parts } from "@/session/messages/SessionUserMessage.js";
import { build_session_message_meta } from "@/session/messages/SessionMessageMeta.js";
import { SessionMessageCache } from "@/session/messages/SessionMessageCache.js";
import { resolve_stable_part_sequence } from "./SessionStablePrefix.js";
import { resolve_session_message_state } from "@/session/messages/SessionMessageState.js";
import { next_agent_part_sequence, resolve_changed_agent_parts } from "@/session/messages/SessionAgentParts.js";
import type { SessionMessageStorageStats, SessionStorage } from "@/types/store/SessionStorage.js";
import { persist_user_prompt_file_parts } from "@/model/messages/SessionAttachmentMapper.js";
import type { AppendExternalSessionAgentMessageInput, AppendExternalSessionUserMessageInput, AppendSessionAgentErrorPartInput, AppendSessionPromptMessageInput, AppendSessionUserMessageInput, OpenSessionAgentMessageInput, SessionMessagesOptions } from "@/types/session/SessionMessages.js";
import type { SessionAttachmentStore } from "@/types/store/SessionAttachmentStore.js";

export { SessionAgentMessageWriter } from "@/session/messages/SessionAgentMessageWriter.js";
export { normalize_session_user_parts } from "@/session/messages/SessionUserMessage.js";

/** 唯一 Session Message 写入服务。 */
export class SessionMessages {
  readonly session_id: string;
  private readonly store: SessionStorage;
  private readonly attachment_store: SessionAttachmentStore;
  /** Message 运行缓存与 Mutation 发布边界。 */
  private readonly cache: SessionMessageCache;
  /** Assistant 草稿与 Interaction 的串行状态转换器。 */
  private readonly agent_state: SessionAgentMessageState;
  /** 当前 Message 恢复事务；并发初始化共享同一个 Promise。 */
  private initialize_promise: Promise<void> | null = null;
  /** 写前结果的只读恢复入口，不能从消息恢复流程启动模型。 */
  private readonly completions: SessionMessagesOptions["completions"];

  constructor(options: SessionMessagesOptions) {
    this.session_id = String(options.session_id || "").trim();
    this.completions = options.completions;
    this.store = options.store;
    this.attachment_store = options.attachment_store;
    if (!this.session_id) throw new Error("SessionMessages requires session_id");
    this.cache = new SessionMessageCache({
      session_id: this.session_id,
      on_activity: options.on_activity,
      publish: options.publish,
    });
    this.agent_state = new SessionAgentMessageState({
      session_id: this.session_id,
      store: this.store,
      cache: this.cache,
    });
  }

  /** 该 Message 是否仍由未收口的 writer 持有；终态推导与 Action 归属共同依赖它。 */
  private is_held_by_writer(message_id: string): boolean {
    return this.cache.is_held(message_id);
  }

  /** 恢复已有 Message，并收口进程中断遗留的运行状态。 */
  async initialize(): Promise<void> {
    if (!this.initialize_promise) {
      this.initialize_promise = this.restore_messages();
    }
    const initialize_promise = this.initialize_promise;
    try {
      await initialize_promise;
    } catch (error) {
      if (this.initialize_promise === initialize_promise) {
        this.initialize_promise = null;
      }
      throw error;
    }
  }

  /** 恢复中断消息；历史终态消息只补齐稳定水位，不重放收口逻辑。 */
  private async restore_messages(): Promise<void> {
    await this.store.initialize();
    const persisted_messages = await this.store.list_recoverable_agent_messages();
    for (const message of persisted_messages) {
      if (message.state === "done") {
        const stable_part_sequence = resolve_stable_part_sequence(message.parts, message.stable_part_sequence);
        if (stable_part_sequence === message.stable_part_sequence) continue;
        const sealed = { ...message, stable_part_sequence, revision: message.revision + 1 };
        await this.store.update_message({ message: sealed, expected_revision: message.revision, changed_parts: [] });
        this.cache.accept(sealed, false, message);
        continue;
      }
      const completion = message.turn_id ? await this.completions?.read(this.session_id, message.turn_id) : undefined;
      // 可恢复交接使用可撤销的当前错误，保留原始输入；普通中断仍追加不可撤销的错误 Part。
      const pending_handoff = this.completions && !completion && message.state === "streaming"
        && !message.current_error && is_program_handoff(message);
      const updated_at = Date.now();
      const recovered: SessionAgentMessage = {
        ...message,
        state: "done",
        revision: message.revision + 1,
        updated_at,
        ...(pending_handoff ? { current_error: {
          part_id: `error:${generate_id()}`, sequence: next_agent_part_sequence(message.parts),
          type: "error" as const, scope: "turn" as const, code: handoff_interrupted,
          message: "Program handoff interrupted before model execution.", recoverable: true,
        } } : {}),
        parts: [...message.parts.map((part) => {
          if (part.type === "action" && part.state === "running") {
            return {
              ...part,
              state: "failed" as const,
              description: part.description || "Action interrupted before completion.",
            };
          }
          if (part.type === "tool") {
            const existing_interactions = part.interactions ?? [];
            const had_pending_interaction = existing_interactions.some(
              (interaction) => interaction.status === "pending",
            );
            const interactions = had_pending_interaction
              ? existing_interactions.map((interaction) =>
                  interaction.status === "pending"
                    ? {
                        ...interaction,
                        status: "cancelled" as const,
                        cancel_reason: "runtime_interrupted" as const,
                        resolved_at: updated_at,
                      }
                    : interaction,
                )
              : part.interactions;
            if (part.state === "completed" || part.state === "failed") {
              assert_tool_terminal(part);
              return had_pending_interaction ? { ...part, interactions } : part;
            }
            return {
              ...fail_tool(part, { session_id: message.session_id, message_id: message.message_id,
                message_sequence: message.sequence, part_id: part.part_id, type: this.store.type },
                "Tool interrupted before completion."),
              interactions,
            };
          }
          if (
            (part.type === "text" || part.type === "reasoning") &&
            part.state === "streaming"
          ) {
            return { ...part, state: "done" as const };
          }
          return part;
        }), ...(!pending_handoff && (!completion || completion.result.error) && !message.parts.some(part => part.type === "error") ? [{
          part_id: `error:${generate_id()}`,
          sequence: next_agent_part_sequence(message.parts),
          type: "error" as const,
          scope: message.turn_id ? "turn" as const : "session" as const,
          code: completion ? "turn_execution_failed" : "runtime_interrupted",
          message: completion?.result.error ?? "Agent execution was interrupted before completion.",
          recoverable: false,
        }] : [])],
      };
      recovered.stable_part_sequence = resolve_stable_part_sequence(recovered.parts, message.stable_part_sequence);
      const changed_parts = resolve_changed_agent_parts(message.parts, recovered.parts);
      await this.store.update_message({
        message: recovered,
        expected_revision: message.revision,
        changed_parts,
      });
      // 恢复不属于本次订阅范围，只更新内存事实，不发布 Mutation。
      this.cache.accept(recovered, false, message);
    }
  }

  /** 返回调用方独占的运行快照，外部修改不能影响缓存或后续流式投影。 */
  get_message(message_id: string): SessionMessage | undefined {
    const message = this.cache.get(message_id);
    return message ? structuredClone(message) : undefined;
  }

  /** 按稳定标识读取 canonical Message；终态和 User 历史由存储提供。 */
  async read_message(message_id: string): Promise<SessionMessage | null> {
    await this.ensure_initialized();
    return this.get_message(message_id) ?? await this.store.read_message(message_id);
  }

  /** 追加一条 canonical User Message。 */
  async append_user_message(
    input: AppendSessionUserMessageInput,
  ): Promise<SessionUserMessage> {
    if (input.meta && input.meta.from.kind !== "user") throw new Error("User Message requires a user input actor");
    const message_id =
      String(input.message_id || "").trim() ||
      `user:${this.session_id}:${generate_id()}`;
    const message = await this.create_message((sequence, created_at) => {
      input.assert_receivable?.();
      return ({
      message_id,
      session_id: this.session_id,
      turn_id: input.turn_id,
      sequence,
      revision: 1,
      created_at,
      updated_at: created_at,
      role: "user",
      ...(input.meta ? { meta: structuredClone(input.meta) } : {}),
      // 调用方只提供内容；part_id 是全局主键，必须在这里统一分配。
      parts: input.parts.map((part, index) => ({
        ...structuredClone(part),
        sequence: index + 1,
        part_id: `${message_id}:part:${String(index + 1)}`,
      })),
      });
    }, false, true, input.assert_receivable);
    if (message.role !== "user") {
      throw new Error(`User Message expected: ${message.message_id}`);
    }
    return message;
  }

  /** 创建可持续接收 chunk 的 Assistant Message。 */
  async open_agent_message(
    input: OpenSessionAgentMessageInput,
  ): Promise<SessionAgentMessageWriter> {
    const message_id =
      String(input.message_id || "").trim() ||
      `agent:${this.session_id}:${generate_id()}`;
    // 先建立持有关系，创建消息时的首次接受才会被登记为可写 Message。
    const writer = new SessionAgentMessageWriter({
      type: this.store.type,
      message_id,
      assert_current: input.assert_current,
      state: this.agent_state,
      cache: this.cache,
    });
    this.cache.set_held(message_id);
    try {
      await this.create_message((sequence, created_at) => ({
        message_id,
        session_id: this.session_id,
        turn_id: input.turn_id,
        ...(input.execution_id ? { execution_id: input.execution_id } : {}),
        sequence,
        revision: 1,
        created_at,
        updated_at: created_at,
        role: "agent",
        state: "streaming",
        stable_part_sequence: 0,
        parts: [],
      }), true);
    } catch (error) {
      this.cache.release_held(message_id);
      throw error;
    }
    return writer;
  }

  /** 同一 canonical 消息原位恢复，只能由有效失败检查点取得新 Writer。 */
  async resume_agent_message(message_id: string, revision: number, error_part_id: string, assert_receivable: () => void, assert_current: () => void = assert_receivable, execution_id?: string): Promise<SessionAgentMessageWriter> {
    await this.agent_state.resume(message_id, revision, error_part_id, assert_receivable, execution_id);
    return new SessionAgentMessageWriter({ type: this.store.type, message_id,
      state: this.agent_state, cache: this.cache, assert_current });
  }

  /** 把公开 Session API 的 User 输入转换为 canonical Message 并持久化。 */
  async append_external_user_message(
    input: AppendExternalSessionUserMessageInput,
  ): Promise<boolean> {
    const source_parts = input.parts || [{
      type: "text" as const,
      text: String(input.text || "").trim(),
    }];
    const parts = normalize_session_user_parts(source_parts);
    if (parts.length === 0) return false;
    await this.append_user_message({
      turn_id: `external:${this.session_id}:${Date.now()}`,
      parts,
    });
    return true;
  }

  /** 把公开 Session API 的 Assistant 输入转换为 canonical Message 并持久化。 */
  async append_external_agent_message(
    input: AppendExternalSessionAgentMessageInput,
  ): Promise<boolean> {
    const parts = input.parts || [{
      type: "text" as const,
      text: String(input.text || "").trim(),
    }];
    if (!has_assistant_result_content(parts)) return false;
    const writer = await this.open_agent_message({
      turn_id: `external:${this.session_id}:${Date.now()}`,
    });
    await writer.append_result_parts(parts);
    await writer.complete();
    return true;
  }

  /** 把 Session prompt 转换为 canonical User Message 并持久化。 */
  async append_prompt_message(
    input: AppendSessionPromptMessageInput,
  ): Promise<SessionUserMessage> {
    if (input.prompt.actor.kind !== "user") throw new Error("User Message requires a user prompt actor");
    const query = input.prompt.query;
    const ui_parts = typeof query === "string"
      ? [{ type: "text" as const, text: query.trim() }]
      : await persist_user_prompt_file_parts(
          Array.isArray(query) ? query : [],
          this.attachment_store,
        );
    const canonical = await this.append_user_message({
      turn_id: input.turn_id,
      parts: normalize_session_user_parts(ui_parts),
      meta: build_session_message_meta(input.prompt),
      assert_receivable: input.assert_receivable,
      ...(input.message_id ? { message_id: input.message_id } : {}),
    });
    return canonical;
  }

  /** 准备运行时输入；提交由当前 Turn 的唯一 Assistant Writer 完成。 */
  async prepare_prompt_input(input: PrepareSessionPromptInputInput): Promise<SessionInputContent> {
    return await prepare_session_prompt_input(input, this.attachment_store);
  }

  /** 按来源幂等标识读取已经提交的运行时输入。 */
  async read_input(input_id: string): Promise<{
    /** 该输入所属的完整 Agent Message。 */
    message: SessionAgentMessage;
    /** 已提交的 Input Part。 */
    part: SessionAgentInputPart;
  } | null> {
    await this.ensure_initialized();
    return await this.store.read_input(input_id);
  }

  /** 读取指定 Turn 最近一条 canonical Agent Message。 */
  async read_latest_agent_message(turn_id: string): Promise<SessionAgentMessage | null> {
    return await this.store.read_latest_agent_message(turn_id);
  }

  /**
   * 按稳定 Action ID 落盘一条 canonical Action。
   *
   * 判定顺序固定，三分支互斥：
   * 1. 该 Turn 存在 writer 持有的正文 Message → Action 作为其 Part 内联；
   * 2. 否则存在 id 等于 action_id 的载体 Message → 原地更新其中的 Action Part；
   * 3. 否则新建仅含该 Action Part 的载体 Message。
   *
   * 三个分支都只写 Part，Message 终态统一由 SessionMessageState 推导。
   */
  async persist_action(
    event: SessionActionEvent,
    options?: { publish_mutation?: boolean },
  ): Promise<void> {
    await this.ensure_initialized();
    const publish_mutation = options?.publish_mutation !== false;
    const body = event.turn_id ? this.find_open_message(event.turn_id) : undefined;
    if (body) {
      await this.agent_state.commit_parts(
        body.message_id,
        [this.resolve_streaming_action_part(body, event)],
        { publish_mutation },
      );
      return;
    }
    const existing = this.cache.get(event.action_id) ||
      await this.store.read_message(event.action_id) || undefined;
    if (!existing) {
      await this.create_standalone_action_message(event, publish_mutation);
      return;
    }
    if (existing.role === "agent" && event.status !== "running") {
      await this.update_action_part(event.action_id, event.status, {
        title: event.title,
        description: event.description,
      }, { publish_mutation });
    }
  }

  /** 查找指定 Turn 当前由 writer 持有的正文 Message（同一时刻至多一条）。 */
  private find_open_message(turn_id: string): SessionAgentMessage | undefined {
    const message_id = this.cache.held_message_id();
    if (!message_id) return undefined;
    const message = this.cache.get(message_id);
    if (!message || message.role !== "agent" || message.turn_id !== turn_id) {
      return undefined;
    }
    return message;
  }

  /** 复用已有 Action Part 身份，为被 writer 持有的 Agent Message 构造对齐的 Action Part。 */
  private resolve_streaming_action_part(
    target: SessionAgentMessage,
    event: SessionActionEvent,
  ): SessionAgentActionPart {
    const part_id = `action-part:${event.action_id}`;
    const existing = target.parts.find(
      (part): part is SessionAgentActionPart =>
        part.type === "action" && part.part_id === part_id,
    );
    return create_action_part({
      action_id: event.action_id,
      part_id,
      sequence: existing?.sequence ?? next_agent_part_sequence(target.parts),
      action_type: event.action_type,
      state: event.status,
      title: event.title,
      description: event.description,
    });
  }

  /**
   * 创建只包含单个 Action Part 的独立 Agent Message。
   *
   * 只在当前 Turn 没有 writer 持有的 Agent Message 时使用；Action Part 直接以事件声明的
   * 目标状态落盘，不再先建后改，避免同一个 Action 产生两次 Mutation。
   */
  private async create_standalone_action_message(
    event: SessionActionEvent,
    publish_mutation: boolean,
  ): Promise<void> {
    const description = event.description ??
      (event.status === "failed" ? event.title : undefined);
    const parts = [create_action_part({
      action_id: event.action_id,
      part_id: `action-part:${event.action_id}`,
      sequence: 1,
      action_type: event.action_type,
      state: event.status,
      title: event.title,
      ...(description ? { description } : {}),
    })];
    await this.create_message((sequence, created_at) => ({
      message_id: event.action_id,
      session_id: this.session_id,
      ...(event.turn_id ? { turn_id: event.turn_id } : {}),
      sequence,
      revision: 1,
      created_at,
      updated_at: created_at,
      role: "agent",
      state: resolve_session_message_state(parts, false),
      stable_part_sequence: resolve_stable_part_sequence(parts, 0),
      parts,
    }), event.status === "running", publish_mutation);
  }

  /** 更新 Action 状态，同时保持 message_id 与 sequence 不变。 */
  async update_action_part(
    message_id: string,
    status: "running" | "completed" | "failed",
    changes?: { title?: string; description?: string; data?: JsonObject },
    options?: { publish_mutation?: boolean },
  ): Promise<SessionAgentMessage> {
    const current_message = this.cache.get(message_id) || await this.store.read_message(message_id);
    if (!current_message || current_message.role !== "agent") {
      throw new Error(`Session agent Message not found: ${message_id}`);
    }
    const action = current_message.parts.find(
        (part): part is SessionAgentActionPart => part.type === "action",
      );
    if (!action) throw new Error(`Session Action Part not found: ${message_id}`);
    const next_action: SessionAgentActionPart = {
      ...action,
      state: status,
      ...(changes?.title ? { title: changes.title } : {}),
      ...(changes?.description !== undefined
        ? { description: changes.description }
        : {}),
      ...(changes?.data ? { data: structuredClone(changes.data) } : {}),
    };
    const next_parts = current_message.parts.map((part) =>
      part.part_id === action.part_id ? next_action : part);
    const message: SessionAgentMessage = {
      ...current_message,
      state: resolve_session_message_state(
        next_parts,
        this.is_held_by_writer(message_id),
      ),
      stable_part_sequence: this.is_held_by_writer(message_id) ? current_message.stable_part_sequence
        : resolve_stable_part_sequence(next_parts, current_message.stable_part_sequence),
      parts: next_parts,
      revision: current_message.revision + 1,
      updated_at: Date.now(),
    };
    await this.store.update_message({
      message,
      expected_revision: current_message.revision,
      changed_parts: [next_action],
    });
    this.cache.accept(message, options?.publish_mutation !== false, current_message);
    // next_parts 与当前投影共享未变化的 Parts，对外返回前统一隔离。
    return structuredClone(message);
  }

  /**
   * 将 Error Part 追加到当前 Turn 最后一个 Agent Message。
   *
   * 同一错误码已经存在时保持幂等；只有当前 Turn 从未产生 Agent Message 时，才创建
   * 一个仅含 Error 的失败 Message。这样错误与已经产生的 Text、Tool 和 Diff 始终
   * 共享同一 Message，并由 Part sequence 表达真实顺序。
   */
  async append_error_part(
    input: AppendSessionAgentErrorPartInput,
  ): Promise<SessionAgentMessage> {
    await this.ensure_initialized();
    const target = await this.store.read_latest_agent_message(input.turn_id);
    const existing_error = target?.parts.find(
      (part): part is SessionAgentErrorPart =>
        part.type === "error" && part.code === input.code,
    );
    if (target && existing_error) {
      return target;
    }

    const error_part: SessionAgentErrorPart = {
      part_id: `error:${generate_id()}`,
      sequence: target ? next_agent_part_sequence(target.parts) : 1,
      type: "error",
      scope: input.scope,
      code: input.code,
      message: input.message,
      recoverable: input.recoverable,
    };

    if (target && this.is_held_by_writer(target.message_id)) {
      await this.agent_state.commit_parts(target.message_id, [error_part]);
      const updated = await this.store.read_message(target.message_id);
      if (!updated || updated.role !== "agent") {
        throw new Error(`Agent Message not found after Error Part commit: ${target.message_id}`);
      }
      return updated;
    }

    if (target) {
      const message: SessionAgentMessage = {
        ...target,
        revision: target.revision + 1,
        updated_at: Date.now(),
        parts: [...target.parts, error_part].sort(
          (left, right) => left.sequence - right.sequence,
        ),
      };
      await this.store.update_message({
        message,
        expected_revision: target.revision,
        changed_parts: [error_part],
      });
      this.cache.accept(message, true, target);
      return message;
    }

    const message = await this.create_message((sequence, created_at) => ({
      message_id: `agent:${this.session_id}:${generate_id()}`,
      session_id: this.session_id,
      ...(input.turn_id ? { turn_id: input.turn_id } : {}),
      sequence,
      revision: 1,
      created_at,
      updated_at: created_at,
      role: "agent",
      state: resolve_session_message_state([error_part], false),
      stable_part_sequence: error_part.sequence,
      parts: [error_part],
    }));
    if (message.role !== "agent") {
      throw new Error(`Agent Message expected: ${message.message_id}`);
    }
    return message;
  }

  /** 按 Message sequence 返回一页完整 Message 聚合。 */
  async list_messages(
    input?: ListSessionMessagesInput,
  ): Promise<SessionMessagePage> {
    await this.ensure_initialized();
    const before_sequence = input?.before_sequence;
    if (
      before_sequence !== undefined &&
      (!Number.isInteger(before_sequence) || Number(before_sequence) <= 0)
    ) {
      throw new Error("before_sequence must be a positive integer");
    }
    const limit = Math.min(Math.max(input?.limit ?? 50, 1), 200);
    const page = await this.store.list_message_page({
      ...(before_sequence !== undefined ? { before_sequence } : {}),
      limit: limit + 1,
    });
    const has_more = page.length > limit;
    const messages = has_more ? page.slice(1) : page;
    const start_sequence = messages[0]?.sequence;
    const end_sequence = messages.at(-1)?.sequence;
    const total = await this.store.message_count();
    return {
      items: messages.map((message) => structuredClone(message)),
      total,
      ...(start_sequence !== undefined ? { start_sequence } : {}),
      ...(end_sequence !== undefined ? { end_sequence } : {}),
      ...(has_more && start_sequence !== undefined
        ? { next_before_sequence: start_sequence }
        : {}),
      has_more,
    };
  }

  /** 读取全部真实历史，供 Fork 等明确的全量复制操作使用。 */
  async list_history_messages(): Promise<SessionMessage[]> {
    await this.ensure_initialized();
    return await this.store.list_messages();
  }

  /** 读取已提交输入的内容版本，不加载或克隆全部历史正文。 */
  async read_input_versions(): Promise<import("@/types/store/SessionInputVersions.js").SessionInputVersions> {
    await this.ensure_initialized();
    return await this.store.read_input_versions();
  }

  /** 读取持久计量投影；不从累计账单或派生上下文推断。 */
  async read_context_usage(): Promise<import("@downcity/type").SessionContextUsageState> {
    await this.ensure_initialized();
    return await this.store.read_context_usage();
  }

  /** 读取当前 Session 的存储统计。 */
  async storage_stats(): Promise<SessionMessageStorageStats> {
    await this.ensure_initialized();
    return await this.store.message_stats();
  }

  /** 原地截断历史并同步订阅方，不追加 Action Message。 */
  async truncate_messages(through_sequence: number): Promise<void> {
    await this.ensure_initialized();
    if (this.cache.held_message_id()) throw new Error("Cannot replace history while a message writer is active");
    await this.store.truncate_messages(through_sequence);
    this.cache.publish_history_truncation(through_sequence);
  }

  /** 向当前 Session 导入 fork 来源 Message，并重新分配全部身份和顺序。 */
  async import_messages(messages: SessionMessage[]): Promise<void> {
    const turn_ids = new Map<string, string>();
    const message_ids = new Map<string, string>();
    for (const source of [...messages].sort((a, b) => a.sequence - b.sequence)) {
      const turn_id = source.turn_id
        ? resolve_import_id(turn_ids, source.turn_id, "turn")
        : undefined;
      const message_id = resolve_import_id(
        message_ids,
        source.message_id,
        source.role,
      );
      const copied = structuredClone(source);
      if (copied.role === "agent") {
        // Preserve the exact original disclosure/reference. Fork never invents first disclosure evidence.
        for (const part of copied.parts) if (part.type === "tool") assert_tool_terminal(part);
      }
      await this.create_message((sequence, created_at) => ({
        ...copied,
        message_id,
        session_id: this.session_id,
        ...(turn_id ? { turn_id } : {}),
        sequence,
        revision: 1,
        created_at,
        updated_at: created_at,
        origin: {
          session_id: source.session_id,
          message_id: source.message_id,
          ...(source.turn_id ? { turn_id: source.turn_id } : {}),
        },
      }));
    }
  }

  private async create_message(
    factory: (sequence: number, created_at: number) => SessionMessage,
    draft = false,
    publish_mutation = true,
    assert_receivable?: () => void,
  ): Promise<SessionMessage> {
    await this.ensure_initialized();
    const candidate = factory(1, Date.now());
    if (draft && (candidate.role !== "agent" || candidate.state !== "streaming")) {
      throw new Error("Draft Message must be a streaming Agent Message");
    }
    const { sequence: _unallocated_sequence, ...input } = candidate;
    const message = await this.store.create_message(input, { assert_receivable });
    this.cache.accept(message, publish_mutation);
    return message;
  }

  /** 根据本轮工具执行状态判断是否已阻塞在用户输入。 */
  blocked_on_user(turn_id?: string): boolean {
    return this.agent_state.blocked_on_user(turn_id);
  }

  /** 读取等待中交互的消息投影。 */
  list_pending_interactions(): SessionAgentInteraction[] {
    return this.agent_state.list_pending_interactions();
  }

  /** 原子创建 Interaction，并把关联 Tool 转为 waiting-user。 */
  async request_interaction(
    request: SessionInteractionRequest,
  ): Promise<SessionAgentInteraction> {
    return await this.agent_state.request_interaction(request);
  }

  /** 原子保存用户响应，并按 Interaction 结果恢复或终止关联 Tool。 */
  async resolve_interaction(
    interaction_id: string,
    response: SessionInteractionResponse,
  ): Promise<SessionAgentInteraction> {
    return await this.agent_state.resolve_interaction(
      interaction_id,
      response,
    );
  }

  /** 原子结束未响应 Interaction，并把关联 Tool 标记为失败。 */
  async close_interaction(
    interaction_id: string,
    input: SessionInteractionCloseInput,
  ): Promise<SessionAgentInteraction> {
    return await this.agent_state.close_interaction(interaction_id, input);
  }

  private async ensure_initialized(): Promise<void> {
    await this.initialize();
  }
}

function resolve_import_id(map: Map<string, string>, source_id: string, prefix: string): string {
  const existing = map.get(source_id);
  if (existing) return existing;
  const created = `${prefix}:${generate_id()}`;
  map.set(source_id, created);
  return created;
}

/** 构造一个 canonical Action Part。 */
function create_action_part(input: {
  /** Action 稳定业务标识。 */
  action_id: string;
  /** Part 在所属 Message 内的稳定标识。 */
  part_id: string;
  /** Part 在所属 Message 内的顺序号。 */
  sequence: number;
  /** Action 业务类别。 */
  action_type: string;
  /** Action 生命周期状态。 */
  state: SessionActionStatus;
  /** Action 展示标题。 */
  title: string;
  /** Action 展示描述。 */
  description?: string;
  /** Action 结构化附加数据。 */
  data?: JsonObject;
}): SessionAgentActionPart {
  return {
    part_id: input.part_id,
    sequence: input.sequence,
    type: "action",
    action_id: input.action_id,
    action_type: input.action_type,
    state: input.state,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    ...(input.data ? { data: structuredClone(input.data) } : {}),
  };
}
