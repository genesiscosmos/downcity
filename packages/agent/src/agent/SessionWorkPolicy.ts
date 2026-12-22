/**
 * Session 写操作策略：从可信调用身份校验角色、深度与不可变直接父子关系。
 * 只有生命周期管理和直属工作追加要求直接父子关系，读取与同级咨询不授予控制权。
 */
import { read_session_delegation_depth, resolve_delegation_blocked_reason } from "@downcity/type";
import type { SessionDescriptor } from "@downcity/type";
import type { SessionDelegationCaller } from "@/types/agent/SessionDelegation.js";
import type { SessionWorkCaller, SessionWorkTarget } from "@/types/agent/SessionWork.js";

/** 按当前会话的创建事实和递归深度校验新工作。 */
export function require_work_creator(caller: SessionWorkCaller): void {
  const blocked = resolve_delegation_blocked_reason(caller);
  if (blocked) throw new Error(blocked);
}

/** 校验目标所属 Agent 及不可变直接父子关系；调用方 Agent 可以不同。 */
export function require_direct_work_child(
  agent_id: string,
  caller: SessionWorkCaller,
  target: SessionWorkTarget,
): void {
  require_work_creator(caller);
  if (!caller.agent_id || !caller.session_id || target.agent_id !== agent_id
    || target.type !== "work"
    || target.parent?.session_id !== caller.session_id
    || target.parent_session_type !== caller.type
    || target.parent?.agent_id !== caller.agent_id
    || read_session_delegation_depth(target) !== read_session_delegation_depth(caller) + 1) {
    throw new Error("session_target_forbidden: target must be a directly created Work Session");
  }
}

/** 根据创建记录生成固定来源，追加执行不重新计算关系。 */
export function create_work_descriptor(caller: SessionDelegationCaller): SessionDescriptor {
  return {
    type: "work", kind: "work",
    delegation_depth: read_session_delegation_depth(caller) + 1,
    parent: {
      agent_id: caller.agent_id,
      session_id: caller.session_id,
      turn_id: caller.turn_id,
      call_id: caller.tool_call_id,
    },
    parent_session_type: caller.type,
    ...(caller.type === "chat" ? { root_chat_session_id: caller.session_id }
      : typeof caller.root_chat_session_id === "string"
        ? { root_chat_session_id: caller.root_chat_session_id } : {}),
  };
}
