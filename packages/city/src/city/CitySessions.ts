/** 将三种来源约束到同一会话接口，执行和持久化仍由目标 Agent 负责。 */

import { get_agent_main_workspace_id } from '../workspace/WorkspaceIdentity.js';
import { session_control } from './transport/SessionControl.js';
import { session_contract } from './transport/SessionContract.js';
import { randomUUID } from 'node:crypto';
import type { Agent, AgentSession, RemoteAgentSession } from '@downcity/agent';
import { method_proxy } from './transport/MethodBinding.js';
import { command_names } from './rpc/SessionMethods.js';
import { public_receipt, type SessionCommands } from './rpc/Resources.js';
import { project, session_client } from './rpc/Registry.js';
import { RemoteSession } from '../remote/RemoteSession.js';
import { RemoteAgentCore } from '../remote/RemoteAgentCore.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import type { SessionOperation } from '../local/resources/SessionOperations.js';
import type { SessionResources } from '../local/resources/SessionResources.js';
import { validate_resource_input } from '../local/resources/ResourceInput.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import type { CityAgent, CitySession, CitySessionInfo } from './types/CitySession.js';
import type { CityCore } from './runtime/CityCore.js';

/** IPC 解码边界。调用点使用真实的操作名，避免在每个调用处重复断言返回类型。 */
function managed_call<K extends SessionOperation>(client: LocalHostClient, method: `session.${K}`,
  input: Record<string, unknown>, options?: Parameters<LocalHostClient['call']>[2]) {
  return client.call(method, input, options) as ReturnType<SessionResources[K]>;
}

/** 每页只解析一次分页参数。只读引用动态解析来源，已打开的会话始终使用原连接。 */
function history_reader(signal: AbortSignal,
  read: (paging: ReturnType<typeof session_contract.messages.paging.parse>) => ReturnType<CitySession['messages']>): CitySession['messages'] {
  return async input => {
    signal.throwIfAborted();
    return read(session_contract.messages.paging.parse({ limit: 50, ...input }));
  };
}

/** 管理引用和已有流式 Actor 均以本次返回的身份为准，不再读取第二份快照。 */
export function assert_session_identity(session: CitySession | RemoteAgentSession, id: string, type: string, workspace_id?: string, kind?: string) {
  const actual_workspace = 'get' in session ? session.get('workspace_id') : session.workspace_id;
  if (session.id !== id || session.type !== type || (workspace_id !== undefined && actual_workspace !== workspace_id)
    || (kind !== undefined && session.kind !== kind)) {
    throw new ResourceError('dependency_conflict', 'Session address changed; refresh before continuing', 4);
  }
}

/** 引用只绑定身份。每次查询时重新解析，写入后则沿原连接返回已提交的引用。 */
type SessionSource = LocalHostClient | RemoteAgentCore | Agent;

/** Resolve the address on each read, without retaining a domain instance or permission. */
function session_refs(agent_id: string, signal: AbortSignal,
  resolve: () => SessionSource): CityAgent['sessions']['ref'] {
  return (session_id, requested_type = 'chat', { archived = false } = {}) => {
    if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
    signal.throwIfAborted();
    const { session_id: id, type = requested_type } = session_contract.get.input.parse({ session_id, type: requested_type });
    return {
      id, type,
      messages: history_reader(signal, async paging => {
        const source = resolve();
        if ('call' in source) {
          return managed_call(source, session_contract.messages.ipc, { agent: agent_id, session_id: id, type, archived, ...paging });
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
      }),
    };
  };
}

/** 只捕获所属连接，关闭时释放订阅，绝不停止远端任务。 */
export function city_sessions(agent_id: string, resolve: () => SessionSource,
  signal: AbortSignal, rpc: import('./rpc/Kernel.js').Call, host?: CityCore): CityAgent['sessions'] {

  function read_session<K extends 'catalog' | 'workspace_activity' | 'record' | 'tool_detail'>(method: K, input: object) {
    signal.throwIfAborted();
    const local = resolve();
    if (!('call' in local)) throw new ResourceError('capability_missing', 'Session browsing requires a local City connection', 5);
    return managed_call(local, `session.${method}`, { ...input, agent: agent_id });
  }

  function committed(source: SessionSource, info: import('@downcity/agent').AgentSessionInfo) {
    return reference(source, info, source instanceof RemoteAgentCore ? source.committed_session(info) : undefined);
  }

  function reference(source: SessionSource, info: Pick<CitySessionInfo, 'id' | 'type' | 'kind'> & { /** 持久化会话所属工作区。 */ workspace_id?: string | null }, actor?: AgentSession | RemoteAgentSession): CitySession {
    const local = 'call' in source ? source : undefined;
    function require_local() {
      if (!local) throw new ResourceError('capability_missing', 'Local City connection required', 5);
      return local;
    }
    const { id, type, kind } = info;
    const workspace_id = info.workspace_id ?? (actor instanceof RemoteSession ? actor.get('workspace_id') : undefined);
    const address = { agent: agent_id, type, session_id: id, expected_workspace_id: workspace_id, expected_kind: kind };
    // Handles produced by the persistent owner share one command surface over either IPC or WebSocket.
    const commands = !host && workspace_id ? session_client({ ...address, expected_workspace_id: workspace_id }, input => {
      signal.throwIfAborted();
      return rpc(input);
    }) : undefined;
    function call<K extends 'compact' | 'rename' | 'remove' | 'settings' | 'set_settings' | 'rewrite' | 'enqueue'>(method: K, fields: object = {}) {
      signal.throwIfAborted();
      const client = require_local();
      const input = { ...fields, ...address };
      validate_resource_input(`session.${method}`, input);
      return managed_call(client, `session.${method}`, input, { timeout_ms: 130000 });
    }
    const control = session_control(address, actor ?? ((method, input) => managed_call(require_local(), `session.${method}`, input,
      method === 'retry_model_step' ? { timeout_ms: 300000 } : undefined)), signal);
    return {
      // 普通声明直接复用生成的代理。仅覆盖有本机扩展或返回会话引用的方法。
      ...(commands ?? method_proxy<SessionCommands>()(command_names, async () => {
        signal.throwIfAborted();
        throw new ResourceError('capability_missing', 'Session commands unavailable', 5);
      })),
      id, type, kind, workspace_id,
      settings: options => call('settings', { for_execution: options?.for_execution }),
      compact: () => call('compact'),
      set_settings: settings => call('set_settings', { settings }),
      rename: title => call('rename', { title }),
      remove: () => call('remove'),
      async fork(message_id, title) {
        signal.throwIfAborted();
        if (!commands) throw new ResourceError('capability_missing', 'Session commands unavailable', 5);
        const branch = await commands.fork(message_id, title);
        if (branch.id === id || branch.workspace_id !== workspace_id || branch.type !== type) throw Error('Invalid branch address');
        return committed(source, branch);
      },
      async rewrite(input) {
        const result = await call('rewrite', input);
        return { session: reference(source, result.session), turn_id: result.turn_id };
      },
      messages: history_reader(signal, actor
        ? paging => actor.messages(paging)
        : paging => managed_call(require_local(), session_contract.messages.ipc, { ...paging, ...address })),
      async pending() {
        signal.throwIfAborted();
        if (!local) throw new ResourceError('capability_missing', 'Chat queue requires a local City connection', 5);
        return managed_call(local, 'session.pending', address);
      },
      enqueue: async (message, request_id, draft) => call('enqueue', { message, request_id, draft }),
      async send(message, request_id: string = randomUUID()) {
        signal.throwIfAborted();
        if (!request_id.trim()) throw new TypeError('request_id is required');
        validate_resource_input('session.send', { ...address, message, request_id });
        if (commands && typeof message === 'string') return commands.send(message, request_id);
        if (actor) {
          if (typeof message !== 'string') throw new ResourceError('capability_missing', 'Model-bound submission requires a local City connection', 5);
          const turn = await actor.prompt({ query: message, request_id });
          // 调用方只等待受理，远程连接断开时结束本地等待。
          void turn.finished.catch(() => {});
          return { request_id, turn_id: turn.id };
        }
        const receipt = await managed_call(require_local(), 'session.send', { ...address, message, request_id, no_wait: true });
        return { request_id, turn_id: receipt.turn_id };
      },
      ...control,
      stop: (turn_id, checkpoint) => commands && turn_id !== undefined && checkpoint === undefined
        ? commands.stop(turn_id) : control.stop(turn_id, checkpoint),
      async submit_private_question(answer) {
        signal.throwIfAborted();
        const input = { ...address, answer };
        validate_resource_input('session.submit_private_question', input);
        if (local) {
          await managed_call(local, 'session.submit_private_question', input);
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
        if (!request_id.trim()) throw new TypeError('request_id is required');
        if (local) return managed_call(local, 'session.receipt', { ...address, request_id });
        if (commands) return public_receipt(await commands.receipt(request_id));
        throw new ResourceError('capability_missing', 'Session receipt unavailable', 5);
      },
      async watch(subscriber, on_close) {
        signal.throwIfAborted();
        if (!actor) return require_local().watch(address, { subscriber, on_close });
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
    ref: session_refs(agent_id, signal, resolve),
    catalog: async input => read_session('catalog', input),
    workspace_activity: async () => read_session('workspace_activity', {}),
    record: async input => read_session('record', input),
    tool_detail: async input => read_session('tool_detail', input),
    async default_chat({ create = false } = {}) {
      signal.throwIfAborted();
      const local = resolve();
      if (!('call' in local)) throw new ResourceError('capability_missing', 'Default chat requires a local City connection', 5);
      const session = await managed_call(local, 'session.default_chat', { agent: agent_id, create });
      return session ? reference(local, session) : null;
    },
    async create({ type = 'chat', kind = type, workspace_id } = {}) {
      signal.throwIfAborted();
      const source = resolve();
      if (type === 'chat' && workspace_id !== undefined) throw new TypeError('Chat uses the Agent private Workspace');
      if (!host && workspace_id !== undefined && !('call' in source && workspace_id === get_agent_main_workspace_id(agent_id))) {
        if (type !== 'work') throw new TypeError('Projects require Work Sessions');
        const info = await project.proxy(workspace_id, rpc).create_work(agent_id, kind);
        if (info.workspace_id !== workspace_id || info.kind !== kind) throw Error('Session address conflict');
        return committed(source, info);
      }
      if ('call' in source) {
        const result = await managed_call(source, session_contract.create.ipc, { ...session_contract.create.input.parse({ type, kind }), agent: agent_id, workspace: workspace_id });
        return reference(source, result.session);
      }
      if (workspace_id !== undefined && host) {
        const workspace = host.workspaces.get(workspace_id);
        if (!workspace) throw new ResourceError('workspace_missing', 'Workspace not found', 4);
        const session = await (source as Agent).sessions.create({ type, kind, workspace });
        return reference(source, session, session);
      }
      const session = await source.sessions.create({ type, kind });
      return reference(source, session, session);
    },
    async archive({ id, type = 'chat', operation_id, root_session_id, workspace_id, kind }) {
      signal.throwIfAborted();
      if (type !== 'chat' && type !== 'work') throw new TypeError('Invalid Session type');
      session_contract.get.input.parse({ session_id: id, type });
      const source = resolve();
      if (id !== id.trim()) throw new TypeError('Invalid Session ID');
      const checked = workspace_id !== undefined || kind !== undefined;
      if ('call' in source) {
        const result = await managed_call(source, checked ? 'session.archive_checked' : 'session.archive', {
          agent: agent_id, session_id: id, type, operation_id, root_session_id,
          expected_workspace_id: workspace_id, expected_kind: kind,
        }, { timeout_ms: 130000 });
        if (!result.root_result) throw new ResourceError('dependency_conflict', 'Missing archive result', 4);
        return result.root_result;
      }
      if (checked) throw new ResourceError('capability_missing', 'Archive address checks require a local City connection', 5);
      return source.sessions.archive({ id, type, operation_id, root_session_id });
    },
    async restore(id, archived_at, type) {
      signal.throwIfAborted();
      if (type !== 'chat' && type !== 'work') throw new TypeError('Invalid Session type');
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/iu.test(id)) throw new TypeError('Invalid Session ID');
      if (!Number.isSafeInteger(archived_at) || archived_at < 0) throw new TypeError('Invalid archive version');
      const source = resolve();
      if ('call' in source) {
        const entry = { owner_type: 'agent', owner_id: agent_id, session_id: id, archived_at, type };
        return await source.call('session.restore_archive', { entry }) as string[];
      }
      if (source instanceof RemoteAgentCore) return source.restore_archive(id, archived_at, type);
      return source.sessions.restore(id, { archived_at, type });
    },
    async get(id, selection = 'chat') {
      signal.throwIfAborted();
      const { type = 'chat', workspace_id, kind } = typeof selection === 'string' ? { type: selection } : selection;
      const input = session_contract.get.input.parse({ session_id: id, type });
      const source = resolve();
      let opened: CitySession;
      if ('call' in source) {
        const { session } = await managed_call(source, session_contract.get.ipc, { agent: agent_id, ...input,
          expected_workspace_id: workspace_id, expected_kind: kind });
        if (session.archived) throw new ResourceError('dependency_conflict', 'Archived history cannot execute', 4);
        opened = reference(source, session);
      } else {
        const session = await source.sessions.get(id, type);
        opened = reference(source, session, session);
      }
      assert_session_identity(opened, id, type, workspace_id, kind);
      return opened;
    },
    async list({ type = 'chat', kind, query, limit = 50, cursor, archived = false } = {}) {
      signal.throwIfAborted();
      if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
      const input = session_contract.list.input.parse({ type, kind, query, limit, cursor });
      const source = resolve();
      const page = 'call' in source
        ? await managed_call(source, session_contract.list.ipc, { ...input, agent: agent_id, archived })
        : archived ? await source.sessions.archived(input) : await source.sessions.list(input);
      return { total: page.total, next_cursor: page.next_cursor ?? null,
        items: page.items.map(item => ({ id: item.id, type: item.type, kind: item.kind, title: item.title ?? null, message_count: item.message_count ?? 0,
          ...(archived && item.archived_at !== undefined ? { archived_at: item.archived_at } : {}) })) };
    },
  };
}
