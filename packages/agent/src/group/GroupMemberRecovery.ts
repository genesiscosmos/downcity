/** 群内恢复绑定只在当前进程存活；公开失败 ID 不等于私人模型步骤的执行权限。 */
import type { SessionModelRetryInput } from "@downcity/type";
import type { AgentSession } from "@/types/agent/SessionActor.js";

/** 能恢复的模型步骤，绝不保存在群记录或 IPC 中。 */
export interface GroupMemberRecovery {
  /** 公开失败气泡的唯一身份。 */
  failure_id: string;
  /** 当前成员身份，用于再次确认成员资格。 */
  agent_id: string;
  /** 原成员会话实例；移除、重新加入或释放后不可沿用。 */
  session: AgentSession;
  /** 原始私人 Turn，只用于校验恢复结果。 */
  turn_id: string;
  /** 私有错误与消息的双重身份，由 Session 在提交时再次核实。 */
  binding: SessionModelRetryInput;
}

/** 只恢复当前 Turn 的失败模型调用。无绑定时禁用重试，不能自动改为重发整个 prompt。 */
export async function member_recovery(failure_id: string, agent_id: string, session: AgentSession, turn_id: string): Promise<GroupMemberRecovery | undefined> {
  try {
    const retry = (await session.status()).model_retry;
    if (!retry || (retry.status !== "ready" && retry.status !== "settling")) return;
    const { message_id, error_part_id } = retry;
    const message = (await session.messages({ limit: 1 })).items.at(-1);
    if (message?.role !== "agent" || message.turn_id !== turn_id || message.message_id !== message_id
      || message.current_error?.part_id !== error_part_id) return;
    return { failure_id, agent_id, session, turn_id, binding: { message_id, error_part_id } };
  } catch {
    // 恢复入口不可用不应掩盖本次执行失败，更不能泄露成员存储的错误细节。
    return;
  }
}
