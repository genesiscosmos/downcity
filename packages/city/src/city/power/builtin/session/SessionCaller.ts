/**
 * 会话派发的调用身份边界。Session Power 使用真实调用方身份，
 * 禁止模型覆盖回传目标；不能派发的来源由原因函数统一给出。
 */
import { normalize_session_descriptor, resolve_delegation_blocked_reason } from "@downcity/type";
import type { PowerContext } from "@/power/index.js";

/** 验证发起来源允许派发。 */
export function require_session_coordinator(context: PowerContext): void {
  require_session_reader(context);
  const blocked = resolve_delegation_blocked_reason(context.session);
  if (blocked) throw new Error(blocked);
}

/** 所有角色均可读取当前 Agent 的历史；不依赖委派深度与 Turn。 */
export function require_session_reader(context: PowerContext): void {
  if (!context.session || !context.agent.id) throw new Error("session_context_required: a trusted Agent Session is required");
}

/** 读取使用真实 Session 描述，不要求正在执行的工具轮次。 */
export function session_work_caller(context: PowerContext) {
  require_session_reader(context);
  return { agent_id: context.agent.id, session_id: context.session!.id,
    workspace_id: context.session!.workspace_id, ...normalize_session_descriptor(context.session!) };
}

/** 从运行时生成持久化委派身份，回传始终指向实际发起会话。 */
export function session_delegation_caller(context: PowerContext) {
  require_session_coordinator(context);
  if (!context.session || !context.turn || !context.turn.execution_id || !context.call.tool_call_id) {
    throw new Error("Session work requires an active Session Turn tool call");
  }
  return { agent_id: context.agent.id, session_id: context.session.id, workspace_id: context.session!.workspace_id,
    ...normalize_session_descriptor(context.session),
    turn_id: context.turn.id, execution_id: context.turn.execution_id, tool_call_id: context.call.tool_call_id };
}
