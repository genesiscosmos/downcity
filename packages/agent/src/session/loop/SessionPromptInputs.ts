/**
 * Prompt 的 canonical 接收与身份校验。
 * 运行时输入先预持久化附件及记账，再经 Turn 唯一 writer 提交 input；预处理不构成接收。
 */
import { create_turn_handle, create_completed_turn_handle } from "./SessionTurnHandles.js";
import { completion_unavailable } from "./SessionInputAcceptance.js";
import { nanoid } from "nanoid";
import { isDeepStrictEqual as is_deep_strict_equal } from "node:util";
import { z } from "zod";
import { program_namespace } from "./SessionProgram.js";
import type { SessionCompletionPort } from "@/types/agent/SessionCompletion.js";
import { local_user_prompt_actor } from "@/types/sdk/SessionPromptActor.js";
import { is_agent_session_prompt_input_empty, type AgentSessionPromptInput } from "@/types/sdk/AgentSessionPrompt.js";
import { snapshot_prompt_blocks, describe_prompt_blocks } from "../input/PromptBlocks.js";
import type { SessionAgentInputPart, SessionUserMessage } from "@downcity/type";
import type { NormalizedAgentSessionPromptInput } from "@/types/sdk/AgentSessionPrompt.js";
import { same_session_prompt_actor, session_prompt_actor_schema } from "@/types/sdk/SessionPromptActor.js";
import type { SessionMessages } from "@/session/messages/SessionMessages.js";
import type { SessionTurnContext } from "@/types/turn/SessionTurnContext.js";
import type { PromptRequestIdentity } from "@/types/session/SessionLoop.js";
import type { SessionInputFact } from "./SessionInputFacts.js";

/** 幂等输入同时绑定调用对象与 canonical 主体，禁止输入跨主体复用。 */
export function assert_prompt_actor(fact: SessionInputFact, input: NormalizedAgentSessionPromptInput): void {
  const actor = session_prompt_actor_schema.parse(fact.meta?.from);
  if (!same_session_prompt_actor(actor, input.actor)) throw new Error("request_id belongs to a different Session prompt actor");
  if (("role" in fact.input ? "user" : "input") !== input.input_kind) {
    throw new Error("request_id belongs to a different Session input kind");
  }
}

/** 同一次 canonical 读取同时校验调用对象、Block 与 callback 绑定。 */
export function assert_prompt_binding(previous: SessionInputFact, input: NormalizedAgentSessionPromptInput): void {
  assert_prompt_actor(previous, input);
  if (!is_deep_strict_equal(previous.meta?.program, input.program?.binding)) {
    throw new Error("request_id already belongs to a different program version or input");
  }
  if (!is_deep_strict_equal(previous.meta?.blocks ?? [], describe_prompt_blocks(input.blocks ?? []))) {
    throw new Error("request_id already belongs to different Prompt Blocks or query");
  }
  if (input.callback && !is_deep_strict_equal(previous.meta?.callback, {
    name: input.callback.name, data: input.callback.data ?? null, request_id: input.request_id,
  })) throw new Error("request_id already belongs to a different callback configuration");
}

/** 单次 Prompt 提交所需的接收边界。 */
export interface SessionPromptPersistence {
  /** 已归一化的可信请求，不含 canonical 身份。 */
  prompt: NormalizedAgentSessionPromptInput;
  /** 为输入提供唯一 writer 和实际 Turn 归属的上下文。 */
  turn_context: SessionTurnContext;
  /** canonical 消息及附件预处理入口。 */
  messages: SessionMessages;
  /** 当前工作区根目录，用于解析输入附件。 */
  project_root: string;
  /** 业务 request_id 推导的稳定身份，缺省时生成一次输入身份。 */
  identity?: PromptRequestIdentity;
  /** 提交前最后一次检查停止代次、调用方取消与 Turn 接收窗口。 */
  assert_receivable: () => void;
}

/** 只经唯一输出端口追加 input；附件准备后的取消仍可阻止 canonical 接收。 */
export async function persist_prompt_input(options: SessionPromptPersistence): Promise<SessionUserMessage | SessionAgentInputPart> {
  const { prompt, turn_context, messages, project_root, identity, assert_receivable } = options;
  if (prompt.input_kind === "user") {
    return await messages.append_prompt_message({ prompt, project_root, turn_id: turn_context.session.turn_id,
      ...(identity ? { message_id: identity.message_id } : {}), assert_receivable });
  }
  const assistant = turn_context.output.assistant;
  if (!assistant) throw new Error("Session input requires an Assistant output writer");
  const prepared = await messages.prepare_prompt_input({ prompt, project_root,
    input_id: identity?.input_id ?? `input:${turn_context.session.turn_id}:${nanoid()}`, assert_receivable });
  assert_receivable();
  return await assistant.append_input(prepared, assert_receivable);
}

/** 幂等请求始终返回原调用快照，不从同 Turn 的 Retry 句柄借结果。 */
export async function resolve_idempotent_prompt(options: import("@/types/session/SessionLoop.js").SessionPromptLookupOptions): Promise<import("@/types/sdk/AgentSessionTurn.js").AgentSessionTurnHandle | null> {
  const { existing, active_turn, completions, session_id } = options;
  if (!existing) return null;
  const turn_id = existing.message.turn_id;
  if (!turn_id) throw new Error("Session prompt request identity conflicts with canonical history");
  if (active_turn?.turn_id === turn_id && !active_turn.is_retry) return create_turn_handle(active_turn);
  const prepared = await completions?.read_initial(session_id, turn_id);
  if (prepared) return create_completed_turn_handle({ turn_id, ...prepared.result });
  if (completions) return null;
  throw completion_unavailable(turn_id);
}

/** 校验可并入对话的输入；程序端口只能由独立的本地提交入口装配。 */
export function normalize_prompt(input: AgentSessionPromptInput, force_input: boolean, completions?: SessionCompletionPort): NormalizedAgentSessionPromptInput {
  input.abort_signal?.throwIfAborted();
  const actor = session_prompt_actor_schema.parse(input.actor ?? local_user_prompt_actor);
  if (actor.kind === "runtime" && actor.namespace === program_namespace) throw new Error("session_program_actor_reserved");
  let normalized: NormalizedAgentSessionPromptInput = {
    ...input, program: undefined, actor, input_kind: force_input || actor.kind !== "user" ? "input" : "user",
  };
  if (is_agent_session_prompt_input_empty(normalized)) throw new Error("session.prompt requires a non-empty query");
  if (normalized.blocks?.length) {
    normalized = { ...normalized, blocks: snapshot_prompt_blocks(normalized.blocks) };
  }
  if (normalized.callback) {
    if (!normalized.request_id?.trim()) throw new Error("Session callback requires request_id");
    if (!completions) throw new Error("Session callbacks require an Agent completion runtime");
    completions.validate_callback(normalized.callback.name);
    // JSON 数据先校验再占用，不接受无法重启恢复的函数或循环引用。
    const data = z.json().parse(normalized.callback.data ?? null);
    normalized = { ...normalized, callback: { name: normalized.callback.name, data: structuredClone(data) } };
  }
  return normalized;
}
