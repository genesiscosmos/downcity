/**
 * 注册本机 Session 命令。能力通告和分派由相同的受信清单生成；网络可见性由公开资源另行限定。
 * 仅绑定单个输入对象的方法，订阅、私有宿主辅助函数和事件流不参与反射。
 */
import { session_queries, session_edits } from '../../city/transport/SessionMethods.js';
import { control_names } from '../../city/transport/SessionControl.js';
import { SessionCommands, type SessionAddress } from '../../city/rpc/Resources.js';
import { validate_resource_input } from './ResourceInput.js';
import type { SessionResources } from './SessionResources.js';

type Operation = {
  [K in keyof SessionResources]: SessionResources[K] extends (input: Record<string, unknown>) => Promise<unknown> ? K : never
}[keyof SessionResources];

const common = ['create', 'list', 'get', 'history', 'receipt', 'send', ...control_names.filter(name => name === 'retry_model_step' || name === 'stop'), 'archive'] as const satisfies readonly Operation[];
const online = [
  'archive_checked', 'submit_private_question', ...session_queries, ...session_edits.names,
  'default_chat', 'settings', 'fork', 'rewrite', 'pending',
] as const satisfies readonly Operation[];

/** 管理通道会话调用的返回值仅从已经绑定的宿主操作推导。 */
export type SessionOperation = typeof common[number] | typeof online[number] | typeof control_names[number];

/** ResourceService 在分派前校验请求。绑定时只读取固定名称，绝不按外部路径索引实例。 */
export function bind_session_operations(sessions: SessionResources, connected: boolean) {
  const methods = connected ? [...new Set([...common, ...online, ...control_names])] : common;
  return methods.map(method => [
    `session.${method}`, (input: Record<string, unknown>, signal?: AbortSignal) =>
      method === 'send' ? sessions.send(input, 'local', signal) : sessions[method](input),
  ] as const);
}

/** Both RPC transports bind the same immutable address and call the existing host transaction. */
export function session_commands(sessions: SessionResources, address: SessionAddress, user_id = 'local') {
  return new SessionCommands((method, fields) => {
    const input = { ...fields, ...address };
    validate_resource_input(`session.${method}`, input);
    if (method === 'retry') return sessions.retry_model_step(input);
    return sessions[method](input, user_id);
  });
}
