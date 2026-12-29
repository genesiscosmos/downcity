/**
 * 活动会话控制面。清单同时约束 SDK 方法、IPC 参数和宿主绑定。
 * HTTP 解析自己的信封，已授权的持久宿主与本机 IPC 运行同一组事务。
 * 事件、文件和私密回答各有独立传输生命周期，不从此处自动公开。
 */
import { session_control_fields, type AgentSessionControl } from '@downcity/agent';
import type { SessionResources } from '../../local/resources/SessionResources.js';
import { validate_resource_input } from '../../local/resources/ResourceInput.js';
import { named_methods } from './MethodBinding.js';

export type SessionControl = AgentSessionControl;
const binding = named_methods<SessionControl>()(session_control_fields satisfies Partial<Record<keyof SessionResources, readonly string[]>>);
export const control_names = binding.names;

/** 显式挑选重试参数，禁止客户端对象覆盖已核实的会话地址。 */
function arguments_for(method: keyof SessionControl, fields: Record<string, unknown>) {
  if (method !== 'retry_model_step') return fields;
  const { message_id, error_part_id } = fields.retry as Parameters<SessionControl['retry_model_step']>[0];
  if (!message_id?.trim() || !error_part_id?.trim()) throw new TypeError('message_id and error_part_id are required');
  return { message_id, error_part_id };
}

/** 本机和远程都校验完整交互身份，校验完成后才选择已绑定的执行者。 */
export function session_control(address: Record<string, unknown>, invoke: SessionControl | ((method: keyof SessionControl, input: Record<string, unknown>) => Promise<unknown>), signal?: AbortSignal): SessionControl {
  return binding.proxy(async (method, fields) => {
    signal?.throwIfAborted();
    const input = { ...arguments_for(method, fields), ...address };
    validate_resource_input(`session.${method}`, input);
    if (typeof invoke !== 'function') return binding.invoke(invoke, method, fields);
    const result = await invoke(method, input);
    if (method === 'stop' && result && typeof result === 'object' && 'turn_id' in result && result.turn_id === null) {
      return { stopped: false, reason: 'idle', cancelled_queued_prompts: 0 };
    }
    return result;
  });
}
