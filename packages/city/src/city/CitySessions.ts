/** 将三种来源约束到同一会话接口，执行和持久化仍由目标 Agent 负责。 */
import { session_contract } from './transport/SessionContract.js';
import { randomUUID } from 'node:crypto';
import type { Agent, AgentSession, RemoteAgentSession } from '@downcity/agent';
import { project } from './rpc/Registry.js';
import { RemoteAgentCore } from '../remote/RemoteAgentCore.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import type { SessionResources } from '../local/resources/SessionResources.js';
import { validate_resource_input } from '../local/resources/ResourceInput.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import type { CityAgent, CitySession, CitySessionInfo } from './types/CitySession.js';
import type { CityCore } from './runtime/CityCore.js';

/** 两类引用使用同一分页边界。 */
function message_paging(input: Parameters<CitySession['messages']>[0]) {
  return session_contract.messages.paging.parse({ limit: 50, ...input });
}

/** Resolve the address on each read, without retaining a domain instance or permission. */
export function session_refs(agent_id: string, signal: AbortSignal,
  resolve: () => LocalHostClient | RemoteAgentCore | Agent): CityAgent['sessions']['ref'] {
  return (session_id, requested_type = 'chat', { archived = false } = {}) => {
    if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
    signal.throwIfAborted();
    const { session_id: id, type = requested_type } = session_contract.get.input.parse({ session_id, type: requested_type });
    return {
      id, type,
      async messages(input) {
        signal.throwIfAborted();
        const paging = message_paging(input);
        const source = resolve();
        if ('call' in source) {
          return await source.call(session_contract.messages.ipc, { agent: agent_id, session_id: id, type, archived, ...paging }) as Awaited<ReturnType<SessionResources['history']>>;
        }
        if (archived) {
          // 归档按 UUID 寻址；读取消息前核对调用方指定的分类。
          const view = await source.sessions.read_archived(id);
          if (!view.archived || view.session_id !== id || view.metadata.type !== type) {
            throw new ResourceError('resource_not_found', 'Archived Session unavailable', 3);
          }
          signal.throwIfAborted();
          return view.messages(paging);
        }
        if (source instanceof RemoteAgentCore) return source.read_messages(id, type, paging);
        return (await source.sessions.read(id, type)).messages(paging);
      },
    };
  };
}

/** 只捕获所属连接，关闭时释放订阅，绝不停止远端任务。 */
export function city_sessions(agent_id: string, source: LocalHostClient | RemoteAgentCore | Agent,
  signal: AbortSignal, ref: CityAgent['sessions']['ref'], rpc: import('./rpc/Kernel.js').Call, host?: CityCore): CityAgent['sessions'] {
  const local = 'call' in source ? source : undefined;

  function read_session<K extends 'catalog' | 'workspace_activity' | 'record' | 'tool_detail'>(method: K, input: object) {
    signal.throwIfAborted();
    if (!local) throw new ResourceError('capability_missing', 'Session browsing requires a local City connection', 5);
    return local.call(`session.${method}`, { ...input, agent: agent_id }) as ReturnType<SessionResources[K]>;
  }

  function reference(info: Pick<CitySessionInfo, 'id' | 'type' | 'kind'> & { /** 持久化会话所属工作区。 */ workspace_id?: string | null }, actor?: AgentSession | RemoteAgentSession): CitySession {
    const { id, type, kind } = info;
    const workspace_id = info.workspace_id ?? undefined;
    const address = { agent: agent_id, type, session_id: id, expected_workspace_id: workspace_id, expected_kind: kind };
    function call<K extends 'compact' | 'rename' | 'remove' | 'settings' | 'set_settings' | 'fork' | 'rewrite'>(method: K, fields: object = {}) {
      signal.throwIfAborted();
      if (!local) throw new ResourceError('capability_missing', 'Local City connection required', 5);
      const input = { ...fields, ...address };
      validate_resource_input(`session.${method}`, input);
      return local.call(`session.${method}`, input, { timeout_ms: 130000 }) as ReturnType<SessionResources[K]>;
    }
    return {
      id, type, kind, workspace_id,
      settings: options => call('settings', { for_execution: options?.for_execution }),
      compact: () => call('compact'),
      set_settings: settings => call('set_settings', { settings }),
      rename: title => call('rename', { title }),
      remove: () => call('remove'),
      async fork(message_id, title) { return reference(await call('fork', { message_id, title })); },
      async rewrite(input) {
        const result = await call('rewrite', input);
        return { session: reference(result.session), turn_id: result.turn_id };
      },
      async messages(input) {
        signal.throwIfAborted();
        const paging = message_paging(input);
        if (actor) return actor.messages(paging);
        return await local!.call(session_contract.messages.ipc, { ...paging, ...address }) as Awaited<ReturnType<SessionResources['history']>>;
      },
      async pending() {
        signal.throwIfAborted();
        if (!local) throw new ResourceError('capability_missing', 'Chat queue requires a local City connection', 5);
        return await local.call('session.pending', address) as Awaited<ReturnType<SessionResources['pending']>>;
      },
      async enqueue(message, request_id, draft) {
        signal.throwIfAborted();
        if (!local) throw new ResourceError('capability_missing', 'Chat queue requires a local City connection', 5);
        const input = { ...address, message, request_id, draft };
        validate_resource_input('session.enqueue', input);
        return await local.call('session.enqueue', input, { timeout_ms: 130000 }) as Awaited<ReturnType<SessionResources['enqueue']>>;
      },
      async send(message, request_id: string = randomUUID()) {
        signal.throwIfAborted();
        if (!request_id.trim()) throw new TypeError('request_id is required');
        validate_resource_input('session.send', { ...address, message, request_id });
        if (actor) {
          if (typeof message !== 'string') throw new ResourceError('capability_missing', 'Model-bound submission requires a local City connection', 5);
          const turn = await actor.prompt({ query: message, request_id });
          // 调用方只等待受理，远程连接断开时结束本地等待。
          void turn.finished.catch(() => {});
          return { request_id, turn_id: turn.id };
        }
        const receipt = await local!.call('session.send', { ...address, message, request_id, no_wait: true }) as Awaited<ReturnType<SessionResources['send']>>;
        return { request_id, turn_id: receipt.turn_id };
      },
      async status() {
        signal.throwIfAborted();
        if (actor) return actor.status();
        return await local!.call('session.status', address) as Awaited<ReturnType<SessionResources['status']>>;
      },
      async interactions() {
        signal.throwIfAborted();
        if (actor) return actor.interactions();
        return await local!.call('session.interactions', address) as Awaited<ReturnType<SessionResources['interactions']>>;
      },
      async respond(answer) {
        signal.throwIfAborted();
        const input = { ...address, answer };
        validate_resource_input('session.respond', input);
        if (actor) return actor.respond(answer);
        return await local!.call('session.respond', input) as Awaited<ReturnType<SessionResources['respond']>>;
      },
      async submit_private_question(answer) {
        signal.throwIfAborted();
        const input = { ...address, answer };
        validate_resource_input('session.submit_private_question', input);
        if (local) {
          await local.call('session.submit_private_question', input);
          return;
        }
        if (!actor || !('submit_private_question' in actor)) {
          throw new ResourceError('capability_missing', 'Private answers require a local City', 5);
        }
        try { await actor.submit_private_question(answer); }
        catch { throw new ResourceError('submission_failed', 'Private answer submission failed', 4); }
      },
      async receipt(request_id) {
        signal.throwIfAborted();
        if (!local) throw new ResourceError('capability_missing', 'Receipts require a local City connection', 5);
        if (!request_id.trim()) throw new TypeError('request_id is required');
        return await local.call('session.receipt', { ...address, request_id }) as Awaited<ReturnType<SessionResources['receipt']>>;
      },
      async retry_model_step(input) {
        signal.throwIfAborted();
        const { message_id, error_part_id } = input;
        if (!message_id?.trim() || !error_part_id?.trim()) throw new TypeError('message_id and error_part_id are required');
        if (actor) return actor.retry_model_step({ message_id, error_part_id });
        if (!local) throw new ResourceError('capability_missing', 'Model retry is unavailable', 5);
        return await local.call('session.retry_model_step', {
          ...address, message_id, error_part_id,
        }, { timeout_ms: 300000 }) as Awaited<ReturnType<SessionResources['retry_model_step']>>;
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
    ref,
    catalog: input => read_session('catalog', input),
    workspace_activity: () => read_session('workspace_activity', {}),
    record: input => read_session('record', input),
    tool_detail: input => read_session('tool_detail', input),
    async default_chat({ create = false } = {}) {
      signal.throwIfAborted();
      if (!local) throw new ResourceError('capability_missing', 'Default chat requires a local City connection', 5);
      const session = await local.call('session.default_chat', { agent: agent_id, create }) as Awaited<ReturnType<SessionResources['default_chat']>>;
      return session ? reference(session) : null;
    },
    async create({ type = 'chat', kind = type, workspace_id } = {}) {
      signal.throwIfAborted();
      if (type === 'chat' && workspace_id !== undefined) throw new TypeError('Chat uses the Agent private Workspace');
      if (!host && workspace_id !== undefined && !(local && workspace_id === `agent-main:${agent_id}`)) {
        if (type !== 'work') throw new TypeError('Projects require Work Sessions');
        const info = await project.proxy(workspace_id, rpc).create_work(agent_id, kind);
        if (info.workspace_id !== workspace_id || info.kind !== kind) throw Error('Session address conflict');
        const actor = source instanceof RemoteAgentCore ? await source.sessions.get(info.id, info.type) : undefined;
        return reference(info, actor);
      }
      if ('call' in source) {
        const result = await source.call(session_contract.create.ipc, { ...session_contract.create.input.parse({ type, kind }), agent: agent_id, workspace: workspace_id }) as Awaited<ReturnType<SessionResources['create']>>;
        return reference(result.session);
      }
      if (workspace_id !== undefined && host) {
        const workspace = host.workspaces.get(workspace_id);
        if (!workspace) throw new ResourceError('workspace_missing', 'Workspace not found', 4);
        const session = await (source as Agent).sessions.create({ type, kind, workspace });
        return reference(session, session);
      }
      const session = await source.sessions.create({ type, kind });
      return reference(session, session);
    },
    async archive({ id, type = 'chat', operation_id, root_session_id }) {
      signal.throwIfAborted();
      if (type !== 'chat' && type !== 'work') throw new TypeError('Invalid Session type');
      session_contract.get.input.parse({ session_id: id, type });
      if (id !== id.trim()) throw new TypeError('Invalid Session ID');
      if ('call' in source) {
        const result = await source.call('session.archive', {
          agent: agent_id, session_id: id, type, operation_id, root_session_id,
        }, { timeout_ms: 130000 }) as Awaited<ReturnType<SessionResources['archive']>>;
        return result.root_result;
      }
      return source.sessions.archive({ id, type, operation_id, root_session_id });
    },
    async get(id, type = 'chat') {
      signal.throwIfAborted();
      if ('call' in source) {
        const result = await source.call(session_contract.get.ipc, { agent: agent_id, ...session_contract.get.input.parse({ session_id: id, type }) }) as Awaited<ReturnType<SessionResources['get']>>;
        return reference(result.session);
      }
      const session = await source.sessions.get(id, type);
      return reference(session, session);
    },
    async list({ type = 'chat', kind, query, limit = 50, cursor, archived = false } = {}) {
      signal.throwIfAborted();
      if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
      const input = session_contract.list.input.parse({ type, kind, query, limit, cursor });
      const page = 'call' in source
        ? await source.call(session_contract.list.ipc, { ...input, agent: agent_id, archived }) as Awaited<ReturnType<SessionResources['list']>>
        : archived ? await source.sessions.archived(input) : await source.sessions.list(input);
      return { total: page.total, next_cursor: page.next_cursor ?? null,
        items: page.items.map(item => ({ id: item.id, type: item.type, kind: item.kind, title: item.title ?? null, message_count: item.message_count ?? 0 })) };
    },
  };
}
