/**
 * SessionTurnContext 运行时实现。
 *
 * 关键点（中文）
 * - Session 创建并拥有上下文，Executor 和 Tool 通过领域分区协作。
 * - 所有可变数组、Block lease 与取消监听都封装在本模块内。
 * - Block 每次只获得新建的只读快照，不能越过扩展边界访问内核运行能力。
 */

import { revoke_public_answer } from "../SessionPublicAnswer.js";
import { randomUUID } from "node:crypto";
import type { ToolEffect, SessionUserMessage, SessionHookContextBlock, SessionDescriptor } from "@downcity/type";
import type { SessionAssistantResultBatch } from "@/types/turn/SessionAssistantOutput.js";
import type { SessionTurnContext, SessionTurnContextInit } from "@/types/turn/SessionTurnContext.js";
import { normalize_session_descriptor, read_session_call_context } from "@downcity/type";

/** SessionTurnContext 的唯一内置实现。 */
class DefaultSessionTurnContext implements SessionTurnContext {
  readonly model: SessionTurnContext["model"];
  readonly context_window?: number;
  readonly session: SessionTurnContext["session"];
  readonly interactions: SessionTurnContext["interactions"];

  private readonly abort_controller = new AbortController();
  private readonly upstream_abort_signal?: AbortSignal;
  private readonly abort_from_upstream: () => void;
  private disposed = false;
  private workspace_env_snapshot?: Readonly<Record<string, string>>;
  private agent_systems_snapshot: readonly string[] = Object.freeze([]);
  /** 当前 Step 已提交的扩展动态上下文；重试从原请求恢复。 */
  private block_context_fragments_snapshot: readonly SessionHookContextBlock[] = Object.freeze([]);
  private observed_user_messages: SessionUserMessage[] = [];
  private pending_assistant_parts: SessionAssistantResultBatch[] = [];
  private turn_effects: ToolEffect[] = [];

  readonly lifecycle: SessionTurnContext["lifecycle"];
  readonly step: SessionTurnContext["step"];
  readonly input: SessionTurnContext["input"];
  readonly output: SessionTurnContext["output"];
  readonly effects: SessionTurnContext["effects"];

  constructor(private readonly init: SessionTurnContextInit) {
    const session_id = String(init.session_id || "").trim();
    if (!session_id) {
      throw new Error("SessionTurnContext requires a non-empty session_id");
    }
    const turn_id = String(init.turn_id || "").trim();
    if (!turn_id) {
      throw new Error("SessionTurnContext requires a non-empty turn_id");
    }
    const project_root = String(init.project_root || "").trim();
    this.session = Object.freeze({
      session_id,
      ...read_session_call_context(init),
      turn_id,
      execution_id: init.execution_id ?? randomUUID(),
      ...(project_root ? { project_root } : {}),
    });
    this.model = init.model;
    this.context_window = init.context_window;
    this.interactions = init.interactions;

    this.upstream_abort_signal = init.abort_signal;
    this.abort_from_upstream = () => {
      if (!this.abort_controller.signal.aborted) {
        this.abort_controller.abort(this.upstream_abort_signal?.reason);
      }
    };
    if (this.upstream_abort_signal?.aborted) {
      this.abort_from_upstream();
    } else {
      this.upstream_abort_signal?.addEventListener(
        "abort",
        this.abort_from_upstream,
        { once: true },
      );
    }

    this.lifecycle = Object.freeze({
      abort_signal: this.abort_controller.signal,
      abort: (reason?: unknown) => {
        if (!this.abort_controller.signal.aborted) {
          this.abort_controller.abort(reason);
        }
      },
      dispose: async () => await this.dispose(),
    });

    const context = this;
    this.step = Object.freeze({
      get workspace_env() {
        return context.workspace_env_snapshot;
      },
      get agent_systems() {
        return context.agent_systems_snapshot;
      },
      get block_context_fragments() {
        return context.block_context_fragments_snapshot;
      },
      commit: (input) => {
        context.workspace_env_snapshot = Object.freeze({
          ...input.workspace_env,
        });
        context.agent_systems_snapshot = Object.freeze([
          ...input.agent_systems,
        ]);
      },
      resolve_block_context_fragments: async (resolver) =>
        await context.resolve_block_context_fragments(resolver),
    });

    this.input = Object.freeze({
      observe_user_message: (message) => {
        if (message.turn_id !== context.session.turn_id) {
          throw new Error(`Observed User Message belongs to another Turn: ${message.message_id}`);
        }
        context.observed_user_messages.push(structuredClone(message));
      },
      user_messages: () => Object.freeze(
        context.observed_user_messages.map((message) => structuredClone(message)),
      ),
      checkpoint: async () => {
        await context.init.commit_step_input?.();
      },
      has_pending: () => context.init.has_pending_step_input?.() === true,
      append_input: async (input) => {
        if (!context.init.append_input) {
          throw new Error("SessionTurnContext cannot persist runtime input input");
        }
        revoke_public_answer(context);
        await context.init.append_input(structuredClone(input));
      },
    });

    this.output = Object.freeze({
      ...(init.assistant_output ? { assistant: init.assistant_output } : {}),
      enqueue_assistant_parts: (parts, publication) => {
        if (parts.length) context.pending_assistant_parts.push({ parts: [...parts], ...publication });
      },
      take_assistant_parts: () => {
        const parts = context.pending_assistant_parts;
        context.pending_assistant_parts = [];
        return [...parts];
      },
      publish_action: async (event) => {
        await context.init.publish_action?.(event);
      },
      report_model_request_failure: (notice) => {
        context.init.report_model_request_failure?.(notice);
      },
    });

    this.effects = Object.freeze({
      append: (effects) => {
        if (effects.length === 0) return;
        context.turn_effects.push(...effects);
        init.on_effects_changed?.(Object.freeze([...context.turn_effects]));
      },
      snapshot: () => Object.freeze([...context.turn_effects]),
    });
  }

  /** 每步请求前重新检查必要更正，并提交本次不可变上下文。 */
  private async resolve_block_context_fragments(
    resolver: () => Promise<readonly SessionHookContextBlock[]>,
  ): Promise<readonly SessionHookContextBlock[]> {
    const blocks = await resolver();
    this.block_context_fragments_snapshot = Object.freeze(
      (Array.isArray(blocks) ? blocks : []).map((block) => Object.freeze({
        ...block,
        ...(block.citations
          ? { citations: Object.freeze([...block.citations]) as unknown as string[] }
          : {}),
      })),
    );
    return this.block_context_fragments_snapshot;
  }

  /** 闭合当前运行拥有的全部资源。 */
  private async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.upstream_abort_signal?.removeEventListener(
      "abort",
      this.abort_from_upstream,
    );
  }
}

/** 创建一次由 Session Turn 拥有的统一执行上下文。 */
export function create_session_turn_context(
  init: SessionTurnContextInit,
): SessionTurnContext {
  return new DefaultSessionTurnContext(init);
}
