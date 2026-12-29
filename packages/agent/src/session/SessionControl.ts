/**
 * 跨调用方的会话控制契约。参数顺序由执行器签名约束，绑定层可直接消费。
 * 这里只规定领域操作及原请求身份，不依赖 City 的寻址、传输或授权策略。
 */
import type { AgentSessionActor } from '../types/agent/SessionActor.js';

type ArgumentNames<T> = T extends (...args: infer A) => Promise<unknown>
  ? { readonly [I in keyof A]-?: string } : never;

/** 每个可选参数也必须有名字，避免代理静默丢弃新增加的检查点。 */
export const session_control_fields = Object.freeze({
  /** 当前执行状态。 */
  status: [],
  /** 当前等待响应的请求。 */
  interactions: [],
  /** 携带原始请求身份的答复。 */
  respond: ['answer'],
  /** 绑定消息和错误片段的重试。 */
  retry_model_step: ['retry'],
  /** 仅停止指定 Turn 或消息检查点。 */
  stop: ['turn_id', 'expected_message'],
} as const satisfies Partial<{ [K in keyof AgentSessionActor]: ArgumentNames<AgentSessionActor[K]> }>);

/** 外部提交需携带展示时的原始身份；执行器仍须核对当前状态。 */
export type AgentSessionAnswer = Required<Parameters<AgentSessionActor['respond']>[0]>;
export interface AgentSessionControl extends Pick<AgentSessionActor, Exclude<keyof typeof session_control_fields, 'respond'>> {
  /** 回应展示给调用方的那一次请求。 */
  respond(input: AgentSessionAnswer): ReturnType<AgentSessionActor['respond']>;
}

/** 只检查身份是否完整，不断言回答内容有效或调用者获授权。 */
export function has_session_answer_identity(value: unknown): value is Pick<AgentSessionAnswer, 'interaction_id' | 'expected_turn_id' | 'expected_request'> {
  if (!value || typeof value !== 'object') return false;
  const answer = value as Record<string, unknown>;
  return [answer.interaction_id, answer.expected_turn_id, answer.expected_request]
    .every(field => typeof field === 'string' && field.trim());
}
