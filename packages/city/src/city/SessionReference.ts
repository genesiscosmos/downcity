/** 会话引用统一处理地址、生命周期和公开命令。具体消息、控制、审批和流操作在打开时绑定。 */
import { randomUUID } from 'node:crypto';
import type { AgentSession, AgentSessionInfo, RemoteAgentSession } from '@downcity/agent';
import { history_reader } from './CitySessions.js';
import { session_control, type SessionControl } from './transport/SessionControl.js';
import { session_edits } from './transport/SessionMethods.js';
import { method_proxy } from './transport/MethodBinding.js';
import type { Call } from './rpc/Kernel.js';
import { command_names } from './rpc/SessionMethods.js';
import { public_receipt, type SessionCommands, type SessionAddress } from './rpc/Resources.js';
import { session_client } from './rpc/Registry.js';
import { validate_resource_input } from '../local/resources/ResourceInput.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import type { CitySession, CitySessionInfo } from './types/CitySession.js';

export type SessionIdentity = Pick<CitySessionInfo, 'id' | 'type' | 'kind'> & {
  /** 只有持久化工作区已知的引用才能发出带完整地址的 RPC。 */
  workspace_id?: string | null;
};
type Address = Omit<SessionAddress, 'expected_workspace_id'> & {
  /** 未绑定工作区时不猜测默认项目。 */ expected_workspace_id?: string;
};
type Actions = SessionControl & Pick<CitySession,
  'messages' | 'watch' | 'submit_private_question' | 'settings' | 'rewrite' | 'pending' | typeof session_edits.names[number]> & {
  /** 公开文本命令以外的直接提交，不在发送失败后重试。 */
  send(message: Parameters<CitySession['send']>[0], request_id: string): ReturnType<CitySession['send']>;
  /** 仅已认证的管理连接可以查询包含本机结果的回执。 */
  receipt?: CitySession['receipt'];
};
interface Published {
  /** 绑定当前身份的公开调用。 */ rpc: Call;
  /** 使用服务器已提交的地址创建引用，不能再次创建资源。 */ committed(info: AgentSessionInfo): CitySession;
}

/** 地址只从实际会话取得，调用参数不能覆盖。公开回执不能包含本机结果。 */
export function session_reference(agent: string, signal: AbortSignal, info: SessionIdentity,
  bind: (address: Address) => Actions, published?: Published): CitySession {
  const { id, type, kind } = info;
  const workspace_id = info.workspace_id ?? undefined;
  const address = { agent, type, session_id: id, expected_workspace_id: workspace_id, expected_kind: kind };
  const actions = bind(address);
  const commands = published && workspace_id ? session_client({ ...address, expected_workspace_id: workspace_id }, input => {
    signal.throwIfAborted();
    return published.rpc(input);
  }) : undefined;
  const receipt = actions.receipt ?? (async (request_id: string) => {
    if (!commands) throw new ResourceError('capability_missing', 'Session receipt unavailable', 5);
    return public_receipt(await commands.receipt(request_id));
  });
  return {
    ...(commands ?? method_proxy<SessionCommands>()(command_names, async () => {
      signal.throwIfAborted();
      throw new ResourceError('capability_missing', 'Session commands unavailable', 5);
    })),
    ...actions, id, type, kind, workspace_id,
    messages: history_reader(signal, actions.messages),
    async fork(message_id, title) {
      signal.throwIfAborted();
      if (!commands || !published) throw new ResourceError('capability_missing', 'Session commands unavailable', 5);
      const branch = await commands.fork(message_id, title);
      if (branch.id === id || branch.workspace_id !== workspace_id || branch.type !== type) throw Error('Invalid branch address');
      return published.committed(branch);
    },
    async send(message, request_id: string = randomUUID()) {
      signal.throwIfAborted();
      if (!request_id.trim()) throw new TypeError('request_id is required');
      validate_resource_input('session.send', { ...address, message, request_id });
      return commands && typeof message === 'string' ? commands.send(message, request_id) : actions.send(message, request_id);
    },
    stop: (turn_id, checkpoint) => commands && turn_id !== undefined && checkpoint === undefined
      ? commands.stop(turn_id) : actions.stop(turn_id, checkpoint),
    async submit_private_question(answer) {
      signal.throwIfAborted();
      validate_resource_input('session.submit_private_question', { ...address, answer });
      await actions.submit_private_question(answer);
    },
    async receipt(request_id) {
      signal.throwIfAborted();
      if (!request_id.trim()) throw new TypeError('request_id is required');
      return receipt(request_id);
    },
    async watch(subscriber, on_close) {
      signal.throwIfAborted();
      const unsubscribe = await actions.watch(subscriber, on_close);
      if (signal.aborted) { unsubscribe(); signal.throwIfAborted(); }
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', close);
        unsubscribe();
      };
      signal.addEventListener('abort', close, { once: true });
      return close;
    },
  };
}

/** 已打开的 Agent 会话不持有管理通道；直接调用与远端 Actor 使用相同的资源签名。 */
export function actor_reference(agent: string, signal: AbortSignal, published?: Published) {
  const unavailable = async (): Promise<never> => {
    signal.throwIfAborted();
    throw new ResourceError('capability_missing', 'Local City connection required', 5);
  };
  return (actor: AgentSession | RemoteAgentSession) => {
    const state: { /** 从当前会话读取已绑定工作区。 */ get(key: 'workspace_id'): string | null | undefined } = actor;
    const info = { id: actor.id, type: actor.type, kind: actor.kind, workspace_id: state.get('workspace_id') };
    return session_reference(agent, signal, info, address => ({
      ...session_control(address, actor, signal),
      ...session_edits.proxy(unavailable),
      settings: unavailable, rewrite: unavailable, pending: unavailable,
      messages: paging => actor.messages(paging),
      watch: 'watch' in actor ? actor.watch.bind(actor) : async subscriber => actor.subscribe(subscriber),
      async send(message, request_id) {
        if (typeof message !== 'string') return unavailable();
        const turn = await actor.prompt({ query: message, request_id });
        void turn.finished.catch(() => {});
        return { request_id, turn_id: turn.id };
      },
      submit_private_question: 'submit_private_question' in actor ? async answer => {
        try { await actor.submit_private_question(answer); }
        catch { throw new ResourceError('submission_failed', 'Private answer submission failed', 4); }
      } : unavailable,
    }), published);
  };
}
