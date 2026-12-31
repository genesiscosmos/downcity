/** Client 的会话连接绑定。只复用公开的地址与命令语义，管理调用不会回落到远端身份。 */
import { ResourceError } from '@downcity/type';
import {
  actor_sessions, archive_proxy, city_sessions, get_agent_main_workspace_id, actor_reference,
  session_control, session_edits, validate_resource_input, type SessionResults, type SessionIdentity, type CitySession,
  project, session_contract, session_reference, type Call, type LocalHostClient, type RemoteCity,
} from '@downcity/city/client-sdk';

/** IPC 的唯一会话解码点。操作名与返回值受管理清单约束。 */
function managed_call<K extends keyof SessionResults>(client: LocalHostClient, method: `session.${K}`,
  input: Record<string, unknown>, options?: Parameters<LocalHostClient['call']>[2]) {
  return client.call(method, input, options) as SessionResults[K];
}

/** 在打开时绑定本机管理和公开命令。重写与分叉只接受宿主已提交的地址。 */
function local_reference(local: LocalHostClient, agent: string, signal: AbortSignal, rpc: Call) {
  function reference(info: SessionIdentity): CitySession {
    return session_reference(agent, signal, info, address => {
      function edit<K extends typeof session_edits.names[number] | 'settings' | 'rewrite'>(method: K, fields: object) {
        signal.throwIfAborted();
        const input = { ...fields, ...address };
        validate_resource_input(`session.${method}`, input);
        return managed_call(local, `session.${method}`, input, { timeout_ms: 130000 });
      }
      return {
        ...session_control(address, (method, input) => managed_call(local, `session.${method}`, input,
          method === 'retry_model_step' ? { timeout_ms: 300000 } : undefined), signal),
        ...session_edits.proxy(edit),
        settings: options => edit('settings', { for_execution: options?.for_execution }),
        async rewrite(input) {
          const result = await edit('rewrite', input);
          return { session: reference(result.session), turn_id: result.turn_id };
        },
        messages: paging => managed_call(local, session_contract.messages.ipc, { ...paging, ...address }),
        async pending() {
          signal.throwIfAborted();
          return managed_call(local, 'session.pending', address);
        },
        async send(message, request_id) {
          const receipt = await managed_call(local, 'session.send', { ...address, message, request_id, no_wait: true });
          return { request_id, turn_id: receipt.turn_id };
        },
        async submit_private_question(answer) {
          await managed_call(local, 'session.submit_private_question', { ...address, answer });
        },
        receipt: request_id => managed_call(local, 'session.receipt', { ...address, request_id }),
        watch: (subscriber, on_close) => local.watch(address, { subscriber, on_close }),
      };
    }, { rpc, committed: reference });
  }
  return reference;
}

/** 新建项目会话只执行一次；服务器返回的最终地址必须属于指定工作区。 */
async function create_work(rpc: Call, agent: string, workspace: string, type: string, kind: string) {
  if (type !== 'work') throw new TypeError('Projects require Work Sessions');
  const info = await project.proxy(workspace, rpc).create_work(agent, kind);
  if (info.workspace_id !== workspace || info.kind !== kind) throw Error('Session address conflict');
  return info;
}

/** 远端引用不预取 Agent 资料。关闭后在解析任何地址之前拒绝调用。 */
export function remote_sessions(remote: RemoteCity, agent: string, signal: AbortSignal, rpc: Call): ReturnType<typeof city_sessions> {
  const resolve = () => { signal.throwIfAborted(); return remote.agent_core(agent); };
  const reference = actor_reference(agent, signal, {
    rpc, committed: info => reference(resolve().committed_session(info)),
  });
  return city_sessions(signal, {
    ...actor_sessions(signal, resolve, reference, (id, type, _, paging) => resolve().read_messages(id, type, paging)),
    restore: (id, archived_at, type) => resolve().restore_archive(id, archived_at, type),
    async create(type, kind, workspace) {
      const source = resolve();
      if (workspace !== undefined) {
        const info = await create_work(rpc, agent, workspace, type, kind);
        return reference(source.committed_session(info));
      }
      const session = await source.sessions.create({ type, kind });
      return reference(session);
    },
  });
}

/** 只有本机握手成功后才能使用目录查询、受检归档和默认聊天。 */
export function local_sessions(local: LocalHostClient, agent: string, signal: AbortSignal, rpc: Call): ReturnType<typeof city_sessions> {
  const reference = local_reference(local, agent, signal, rpc);
  const query = (path: string, input: Record<string, unknown>) => local.call(path, input);
  const { archives } = archive_proxy(query, query);
  return city_sessions(signal, {
    query: (method, input) => managed_call(local, `session.${method}`, { ...(input as object), agent }),
    read: (id, type, archived, paging) => managed_call(local, session_contract.messages.ipc,
      { agent, session_id: id, type, archived, ...paging }),
    list: (input, archived) => managed_call(local, session_contract.list.ipc, { ...input, agent, archived }),
    async default_chat(create) {
      const session = await managed_call(local, 'session.default_chat', { agent, create });
      return session ? reference(session) : null;
    },
    async open(session_id, type, expected_workspace_id, expected_kind) {
      const { session } = await managed_call(local, session_contract.get.ipc,
        { agent, session_id, type, expected_workspace_id, expected_kind });
      if (session.archived) throw new ResourceError('dependency_conflict', 'Archived history cannot execute', 4);
      return reference(session);
    },
    async create(type, kind, workspace) {
      if (workspace !== undefined && workspace !== get_agent_main_workspace_id(agent)) {
        return reference(await create_work(rpc, agent, workspace, type, kind));
      }
      const { session } = await managed_call(local, session_contract.create.ipc,
        { ...session_contract.create.input.parse({ type, kind }), agent, workspace });
      return reference(session);
    },
    async archive({ id, type, operation_id, root_session_id, workspace_id, kind }) {
      const checked = workspace_id !== undefined || kind !== undefined;
      const result = await managed_call(local, checked ? 'session.archive_checked' : 'session.archive', {
        agent, session_id: id, type, operation_id, root_session_id,
        expected_workspace_id: workspace_id, expected_kind: kind,
      }, { timeout_ms: 130000 });
      if (!result.root_result) throw new ResourceError('dependency_conflict', 'Missing archive result', 4);
      return result.root_result;
    },
    restore(session_id, archived_at, type) {
      const entry = { owner_type: 'agent', owner_id: agent, session_id, archived_at, type } as const;
      return archives.restore(entry);
    },
  });
}
