/** 将三种来源约束到同一会话接口，执行和持久化仍由目标 Agent 负责。 */
import { randomUUID } from 'node:crypto';
import type { Agent, AgentSession, RemoteAgentSession } from '@downcity/agent';
import type { RemoteCityAgent } from '../remote/RemoteCity.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import type { SessionResources } from '../local/resources/SessionResources.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import type { CityAgent, CitySession, CitySessionInfo } from './types/CitySession.js';
import type { CityCore } from './runtime/CityCore.js';

/** 只捕获所属连接，关闭时释放订阅，绝不停止远端任务。 */
export function city_sessions(agent_id: string, source: LocalHostClient | RemoteCityAgent | Agent,
  signal: AbortSignal, host?: CityCore): CityAgent['sessions'] {
  const local = 'call' in source ? source : undefined;

  function reference(info: Pick<CitySessionInfo, 'id' | 'type' | 'kind'>, actor?: AgentSession | RemoteAgentSession): CitySession {
    const { id, type, kind } = info;
    const address = { agent: agent_id, type, session_id: id };
    return {
      id, type, kind,
      async messages(input) {
        signal.throwIfAborted();
        if (actor) return actor.messages(input);
        return await local!.call('session.history', { limit: input?.limit, before_sequence: input?.before_sequence, ...address }) as Awaited<ReturnType<SessionResources['history']>>;
      },
      async send(message, request_id: string = randomUUID()) {
        signal.throwIfAborted();
        if (!message.trim() || !request_id.trim()) throw new TypeError('Message and request_id are required');
        if (actor) {
          const turn = await actor.prompt({ query: message, request_id });
          // 调用方只等待受理，远程连接断开时结束本地等待。
          void turn.finished.catch(() => {});
          return { request_id, turn_id: turn.id };
        }
        const receipt = await local!.call('session.send', { ...address, message, request_id, no_wait: true }) as Awaited<ReturnType<SessionResources['send']>>;
        return { request_id, turn_id: receipt.turn_id };
      },
      async stop(turn_id, expected_message) {
        signal.throwIfAborted();
        if (actor) return actor.stop(turn_id, expected_message);
        const result = await local!.call('session.stop', { ...address, turn_id, expected_message }) as Awaited<ReturnType<SessionResources['stop']>>;
        return result.turn_id === null ? { stopped: false, reason: 'idle', cancelled_queued_prompts: 0 } : result;
      },
      async watch(subscriber, on_close) {
        signal.throwIfAborted();
        if (!actor) return local!.watch(address, { subscriber, on_close });
        const unsubscribe = 'watch' in actor ? await actor.watch(subscriber, on_close) : actor.subscribe(subscriber);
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

  return {
    async create({ type = 'chat', kind = type, workspace_id } = {}) {
      signal.throwIfAborted();
      if (type === 'chat' && workspace_id !== undefined) throw new TypeError('Chat uses the Agent private Workspace');
      if ('call' in source) {
        const result = await source.call('session.create', { agent: agent_id, type, kind, workspace: workspace_id }) as Awaited<ReturnType<SessionResources['create']>>;
        return reference(result.session);
      }
      if (workspace_id !== undefined) {
        if (!host) throw new ResourceError('capability_missing', 'HTTP Workspace selection is unavailable', 5);
        const workspace = host.workspaces.get(workspace_id);
        if (!workspace) throw new ResourceError('workspace_missing', 'Workspace not found', 4);
        const session = await (source as Agent).sessions.create({ type, kind, workspace });
        return reference(session, session);
      }
      const session = await source.sessions.create({ type, kind });
      return reference(session, session);
    },
    async get(id, type = 'chat') {
      signal.throwIfAborted();
      if ('call' in source) {
        const result = await source.call('session.get', { agent: agent_id, session_id: id, type }) as Awaited<ReturnType<SessionResources['get']>>;
        return reference(result.session);
      }
      const session = await source.sessions.get(id, type);
      return reference(session, session);
    },
    async list({ type = 'chat', kind, query, limit = 50, cursor } = {}) {
      signal.throwIfAborted();
      const input = { type, kind, query, limit, cursor };
      const page = 'call' in source
        ? await source.call('session.list', { ...input, agent: agent_id }) as Awaited<ReturnType<SessionResources['list']>>
        : await source.sessions.list(input);
      return { total: page.total, next_cursor: page.next_cursor ?? null,
        items: page.items.map(item => ({ id: item.id, type: item.type, kind: item.kind, title: item.title ?? null, message_count: item.message_count ?? 0 })) };
    },
  };
}
