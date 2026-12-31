/** 共享的会话地址校验、分页及生命周期。实际读写由构造引用时绑定的能力提供。 */
import type { RemoteAgentSession } from '@downcity/agent';
import type { CityAgent, CitySession, CitySessionInfo } from './types/CitySession.js';
import { session_contract } from './transport/SessionContract.js';
import { ResourceError } from '../local/resources/ResourceError.js';
import { session_queries } from './transport/SessionMethods.js';
import { method_proxy } from './transport/MethodBinding.js';

type Sessions = CityAgent['sessions'];
type Category = CitySession['type'];
type Paging = ReturnType<typeof session_contract.messages.paging.parse>;

/** 会话集合只依赖已绑定的领域能力。打开时传递完整的期望身份，不能在结果返回后才验证。 */
export interface SessionBinding extends Pick<Sessions, 'archive' | 'restore'> {
  /** 读取当前页。归档和活动历史是两个独立地址。 */
  read(id: string, type: Category, archived: boolean, paging: Paging): ReturnType<CitySession['messages']>;
  /** 只执行已声明的浏览查询。 */
  query?(name: typeof session_queries[number], input: unknown): Promise<unknown>;
  /** 缺省会话仅由支持该能力的连接提供。 */
  default_chat?(create: boolean): Promise<CitySession | null>;
  /** 创建成功后返回已提交的引用，禁止再发起第二次创建。 */
  create(type: Category, kind: string, workspace_id?: string): Promise<CitySession>;
  /** 返回指定完整地址上的可执行会话。 */
  open(id: string, type: Category, workspace_id?: string, kind?: string): Promise<CitySession>;
  /** 读取单页原始摘要；输出字段由共享视图统一选择。 */
  list(input: ReturnType<typeof session_contract.list.input.parse>, archived: boolean): Promise<{
    /** 当前页原始摘要。 */ items: readonly (Pick<CitySessionInfo, 'id' | 'type' | 'kind'> & Partial<CitySessionInfo>)[];
    /** 查询匹配总数。 */ total: number;
    /** 下一页的不透明位置。 */ next_cursor?: string | null;
  }>;
}

/** 每页只解析一次分页参数。只读引用动态解析来源，已打开的会话始终使用原连接。 */
export function history_reader(signal: AbortSignal,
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

/** 读取时重新解析引用；所有调用随所属城市或客户端关闭而失效。 */
export function city_sessions(signal: AbortSignal, binding: SessionBinding): Sessions {
  return {
    ...method_proxy<Sessions>()(session_queries, async (method, [input]) => {
      signal.throwIfAborted();
      if (!binding.query) throw new ResourceError('capability_missing', 'Session browsing unavailable', 5);
      return binding.query(method, input);
    }),
    ref(session_id, requested_type = 'chat', { archived = false } = {}) {
      if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
      signal.throwIfAborted();
      const { session_id: id, type = requested_type } = session_contract.get.input.parse({ session_id, type: requested_type });
      return { id, type, messages: history_reader(signal, paging => binding.read(id, type, archived, paging)) };
    },
    async default_chat({ create = false } = {}) {
      signal.throwIfAborted();
      if (!binding.default_chat) throw new ResourceError('capability_missing', 'Default chat unavailable', 5);
      return binding.default_chat(create);
    },
    async create({ type = 'chat', kind = type, workspace_id } = {}) {
      signal.throwIfAborted();
      if (type === 'chat' && workspace_id !== undefined) throw new TypeError('Chat uses the Agent private Workspace');
      return binding.create(type, kind, workspace_id);
    },
    async archive({ id, type = 'chat', operation_id, root_session_id, workspace_id, kind }) {
      signal.throwIfAborted();
      if (type !== 'chat' && type !== 'work') throw new TypeError('Invalid Session type');
      session_contract.get.input.parse({ session_id: id, type });
      if (id !== id.trim()) throw new TypeError('Invalid Session ID');
      return binding.archive({ id, type, operation_id, root_session_id, workspace_id, kind });
    },
    async restore(id, archived_at, type) {
      signal.throwIfAborted();
      if (type !== 'chat' && type !== 'work') throw new TypeError('Invalid Session type');
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/iu.test(id)) throw new TypeError('Invalid Session ID');
      if (!Number.isSafeInteger(archived_at) || archived_at < 0) throw new TypeError('Invalid archive version');
      return binding.restore(id, archived_at, type);
    },
    async get(id, selection = 'chat') {
      signal.throwIfAborted();
      const { type = 'chat', workspace_id, kind } = typeof selection === 'string' ? { type: selection } : selection;
      session_contract.get.input.parse({ session_id: id, type });
      const opened = await binding.open(id, type, workspace_id, kind);
      assert_session_identity(opened, id, type, workspace_id, kind);
      return opened;
    },
    async list({ type = 'chat', kind, query, limit = 50, cursor, archived = false } = {}) {
      signal.throwIfAborted();
      if (typeof archived !== 'boolean') throw new TypeError('archived must be a boolean');
      const input = session_contract.list.input.parse({ type, kind, query, limit, cursor });
      const page = await binding.list(input, archived);
      return { total: page.total, next_cursor: page.next_cursor ?? null,
        items: page.items.map(item => ({ id: item.id, type: item.type, kind: item.kind, title: item.title ?? null, message_count: item.message_count ?? 0,
          ...(archived && item.archived_at !== undefined ? { archived_at: item.archived_at } : {}) })) };
    },
  };
}
