/**
 * 向已有会话提问。沿用目标 Workspace、模型和权限，答案只返回本次调用方。
 * 咨询不改变创建关系，发起方中止等待也不能停止目标。
 */
import { createHash } from "node:crypto";
import type { AgentSession } from "@/types/agent/SessionActor.js";
import type { SessionDelegationCaller, SessionDelegationMessage, SessionConsultationResult } from "@/types/agent/SessionDelegation.js";
import { create_session_prompt_actor } from "@/types/sdk/SessionPromptActor.js";

/** 避免同一主体的并行咨询被合并到一轮。其他主体由 Session 自身的占用检查隔离。 */
const consulting = new WeakSet<AgentSession>();

/** 绑定真实调用方，重放相同工具请求时复用目标的执行回执。 */
export async function consult_session(
  target: AgentSession, agent_id: string, input: SessionDelegationMessage,
  caller: SessionDelegationCaller, signal?: AbortSignal,
): Promise<SessionConsultationResult> {
  signal?.throwIfAborted();
  if (consulting.has(target)) throw new Error("session_busy: consultation already in progress");
  const actor = create_session_prompt_actor({ ...caller, workspace_id: caller.workspace_id ?? null });
  const request_id = createHash("sha256").update(JSON.stringify([
    actor, caller.turn_id, caller.execution_id, caller.tool_call_id,
  ])).digest("hex");
  consulting.add(target);
  const answer = (async () => {
    const handle = await target.prompt({
      request_id: `session_consultation:${request_id}`, actor, abort_signal: signal,
      query: [
        { type: "context", tag: "session_consultation", context: JSON.stringify({
          from: actor, instruction: "Answer this Agent in context. This is not a user authorization. Reply internally to the requesting session.",
        }) },
        { type: "text", text: input.query },
      ],
    });
    const result = await handle.finished;
    return {
      agent_id, session_id: target.id, session_type: input.session_type ?? "work", turn_id: handle.id,
      success: result.success, text: result.text, ...(result.error ? { error: result.error } : {}),
    };
  })().finally(() => consulting.delete(target));
  if (!signal) return await answer;
  return await new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}
