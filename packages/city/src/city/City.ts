/** City 公共入口。自建对象拥有执行资源，连接对象仅持有本次访问的客户端。 */
import { method_proxy } from './transport/MethodBinding.js';
import { agent_queries, group_queries, workspace_queries } from '../local/resources/DirectoryQueries.js';
import { directory_client, records, direct_records } from './rpc/Registry.js';
import type { RecordReader } from './rpc/Resources.js';
import { rpc_operation, type Call } from './rpc/Kernel.js';
import type { GroupChange, GroupSessionResources } from '../local/resources/GroupSessionResources.js';
import type { GroupMessagePageInput, GroupPromptInput, GroupSessionSummary, RespondSessionInteractionInput } from '@downcity/agent';
import type { GroupInput, GroupResources } from '../local/resources/GroupResources.js';
import type { TownConnection, TownAccount, TownConnectionInput, TownConnectionListOptions } from '../local/types/TownConnection.js';
import { project_client, type ProjectManagement } from '../block/projects/ProjectManagement.js';
import { Agent } from '@downcity/agent';
import { city_sessions, session_refs } from './CitySessions.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import { CityCore } from './runtime/CityCore.js';
import type { CityOptions, CityCreateOptions, CityStatus } from './types/CityOptions.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { RemoteCity } from '../remote/RemoteCity.js';
import { local_endpoint } from '../local/process/Endpoint.js';
import { connect_local_city, local_status, stop_local_city } from '../local/process/LocalProcess.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';
import type { BlockSnapshot } from '../block/types/BlockRuntime.js';
import type { WorkspaceResources } from '../local/resources/WorkspaceResources.js';
import type { AgentResources } from '../local/resources/AgentResources.js';

/** 所有公共查询只返回可传输的字段，避免泄漏 Agent 实例和指令。 */
function describe_agent({ id, name, role, description }: RemoteCityAgentInfo): RemoteCityAgentInfo {
  return { id, name, ...(role ? { role: [...role] } : {}), description };
}

/** 从 SDK 方法签名派生惰性调用。只绑定显式开放的方法，不转发任意属性路径。 */
const reference_methods = ['list', 'get', 'create'] as const;
function session_proxy(resolve: () => CityAgent['sessions'], ref: CityAgent['sessions']['ref']): Pick<CityAgent['sessions'], typeof reference_methods[number] | 'ref'> {
  const methods = method_proxy<CityAgent['sessions']>()(reference_methods, async (method, args) => {
    const sessions = resolve();
    return Reflect.apply(sessions[method], sessions, args);
  });
  return { ...methods, ref };
}

/** 一个对象固定指向一个目标。连接与运行实例分别关闭。 */
export class City {
  readonly #creation?: CityCreateOptions;
  readonly #root?: string;
  readonly #remote?: RemoteCity;
  #core?: CityCore;
  #local?: LocalHostClient;
  #starting?: Promise<void>;
  #closing?: Promise<void>;
  #stopping?: Promise<void>;
  readonly #lifetime = new AbortController();
  #ready = false;

  constructor(options?: CityOptions) {
    if (options === undefined) { this.#root = local_endpoint(); return; }
    if (!options || typeof options !== 'object' || 'root' in options) throw new TypeError('Expected City name or endpoint');
    if (typeof options.name === 'string' && options.name.trim() && !('endpoint' in options) && !('token' in options)) {
      this.#creation = { ...options, name: options.name.trim() };
      return;
    }
    if (typeof options.endpoint !== 'string' || !options.endpoint.trim() || Object.keys(options).some(key => key !== 'endpoint' && key !== 'token')) {
      throw new TypeError('Expected either a City name or an endpoint');
    }
    const endpoint = options.endpoint.trim();
    if (/^https?:\/\//i.test(endpoint)) {
      if (options.token !== undefined && typeof options.token !== 'string') throw new TypeError('Invalid City token');
      this.#remote = new RemoteCity({ url: endpoint, token: options.token });
    } else {
      if ('token' in options) throw new TypeError('Only HTTP(S) endpoints accept a token');
      this.#root = local_endpoint(endpoint);
    }
  }

  /** 创建者指定的名称，连接时不推测远端名称。 */
  get models() { return this.host.models; }

  get name(): string | undefined { return this.#creation?.name; }

  /** 仅自建宿主可以显式装配原生对象。连接对象永远不会创建执行核心。 */
  get host(): CityCore {
    this.assert_open();
    if (!this.#creation) throw new ResourceError('capability_missing', 'A connected City has no in-process host', 5);
    return this.#core ??= new CityCore(this.#creation);
  }

  /** 连接已有 City。仅本机目录离线时才调用指定的启动函数，默认启动随包进程。 */
  async start(launch_local?: (root_path: string) => Promise<void>): Promise<void> {
    this.assert_open();
    if (this.#stopping) throw new Error('City is stopping');
    if (launch_local && !this.#root) throw new TypeError('Only local City connections can launch a process');
    if (this.#ready) return;
    this.#starting ??= this.open(launch_local).finally(() => { this.#starting = undefined; });
    await this.#starting;
  }

  private async open(launch_local?: (root_path: string) => Promise<void>): Promise<void> {
    if (this.#creation) await this.host.blocks.settled();
    else if (this.#remote) await this.#remote.agents.list();
    else this.#local = await connect_local_city(this.#root!, launch_local);
    this.assert_open();
    this.#ready = true;
  }

  /** 查询不启动本地进程，也不创建执行实例。 */
  async status(): Promise<CityStatus> {
    this.assert_open();
    if (this.#stopping) return { state: 'stopping' };
    if (this.#root) return local_status(this.#root);
    if (this.#remote) { await this.#remote.agents.list(); return { state: 'ready' }; }
    return { state: this.#ready ? 'ready' : this.#starting ? 'starting' : 'offline' };
  }

  /** 所有公开视图共用连接选择，引用不会延长连接的生命周期。 */
  readonly #call: Call = async input => {
    this.assert_ready();
    if (this.#remote) return this.#remote.rpc(input);
    if (this.#local) return this.#local.call(rpc_operation, input);
    throw new Error('City transport unavailable');
  };

  readonly #directory = directory_client(this.#call);

  /** 连接绑定的应用记录入口，不暴露 Provider 或文件路径。 */
  readonly storage = {
    /** 只创建作用域引用；每次查询都检查连接状态并在宿主重新绑定。 */
    scope: (scope: string): { /** 仅可读取当前应用的记录。 */ readonly records: RecordReader } => {
      this.assert_ready();
      if (!this.#core) return { records: records.proxy(scope, this.#call) };
      return { records: direct_records(scope, id => {
        this.assert_ready();
        return this.host.sdk_records(id);
      }) };
    },
  };

  /** list 仅返回公共目录；登记摘要与编辑定义要求本机连接。 */
  readonly agents = {
    ...agent_queries.proxy((path, input) => this.local_management().call(path, input)),
    list: async (): Promise<RemoteCityAgentInfo[]> => {
      this.assert_ready();
      return this.#core ? this.host.agents.list().map(describe_agent) : this.#directory.list_agents();
    },
    get: async (id: string): Promise<CityAgent | null> => {
      this.assert_ready();
      require_agent_id(id);
      const info = this.#core ? this.host.agents.get(id) : await this.#directory.get_agent(id);
      return info ? this.agent_reference(describe_agent(info)) : null;
    },
    /** 已知 ID 时只构造地址，调用公开方法时才解析当前资源。 */
    ref: (id: string): {
      /** 本连接内的 Agent 地址，不代表已确认存在。 */
      readonly id: string;
      /** 延迟到调用时解析的公开会话方法。 */
      readonly sessions: ReturnType<typeof session_proxy>;
    } => {
      this.assert_ready();
      require_agent_id(id);
      return { id, sessions: session_proxy(() => this.agent_sessions(id), this.session_refs(id)) };
    },
    create: async (input: CityAgentInput): Promise<CityAgent> => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Agent creation is unavailable', 5);
      const { id, name, description = '', ...settings } = input;
      if (!name.trim()) throw new TypeError('Agent name is required');
      if (this.#local) {
        const { agent, summary } = await this.#local.call('agent.create', { ...input }, { timeout_ms: 130000 }) as Awaited<ReturnType<AgentResources['create']>>;
        return { ...this.agent_reference(describe_agent({ ...agent, id: agent.agent_id })), summary };
      }
      require_agent_id(id);
      if (Object.keys(settings).length) throw new ResourceError('capability_missing', 'Agent settings require a local connection', 5);
      return this.agent_reference(describe_agent(this.host.agents.add(new Agent({ id, name, description }))));
    },
    update: async (id: string, input: Partial<Omit<CityAgentInput, 'id' | 'definition_id'>> & {
      /** 编辑时读取的定义版本，防止覆盖其他客户端的变更。 */
      if_revision?: string;
    }) => {
      const result = await this.local_management().call('agent.update', { ...input, id }, { timeout_ms: 130000 }) as Awaited<ReturnType<AgentResources['update']>>;
      return { ...result.summary, revision: result.saved_revision };
    },
    set_avatar: async (id: string, image: Uint8Array | 'generate' | 'remove'): ReturnType<AgentResources['set_avatar']> => {
      const local = this.local_management();
      if (typeof image !== 'string' && image.byteLength > 2 * 1024 * 1024) throw new RangeError('Agent avatar must be 2 MiB or smaller');
      const input = typeof image === 'string' ? { id, action: image } : { id, action: 'upload', content: Buffer.from(image).toString('base64') };
      return local.call('agent.avatar', input) as ReturnType<AgentResources['set_avatar']>;
    },
    remove: async (id: string, options: {
      /** 确认删除时的配置版本。 */
      if_revision?: string;
      /** 已确认的 Agent 实例身份，防止误删同名新实例。 */
      if_incarnation?: string;
      /** 同一删除操作重试时复用的 UUID v4。 */
      operation_id?: string;
    } = {}): ReturnType<AgentResources['delete']> =>
      this.local_management().call('agent.delete', { ...options, id }, { timeout_ms: 130000 }) as ReturnType<AgentResources['delete']>,
  };

  /** 清空本机所有 Agent 和 Group 的归档，返回删除数量和失败的所有者数量。 */
  async clean_session_archives() {
    return await this.local_management().call('session.clean_archives', {}, { timeout_ms: 130000 }) as {
      /** 所有成功操作实际移除的会话数量。 */
      removed_count: number;
      /** 不可用或清理失败的所有者数量。 */
      failed_count: number;
    };
  }

  /** 本机群组定义与会话摘要。每个客户端独立维护当前选中的会话。 */
  readonly groups = {
    sessions: (id: string) => {
      const local = this.local_management();
      const call = <T = void>(method: string, input: Record<string, unknown> = {}) =>
        local.call(`group.session.${method}`, { ...input, id }, { timeout_ms: 130000 }) as Promise<T>;
      return {
        watch: (group: (change: GroupChange) => void | Promise<void>, on_close: (error: Error) => void) => local.watch({ id }, { group, on_close }),
        self: () => call<string>('self'),
        create: (workspace_id?: string) => call<string>('create', { workspace_id }),
        messages: (session_id: string, input: GroupMessagePageInput = {}) =>
          call<Awaited<ReturnType<GroupSessionResources['messages']>>>('messages', { ...input, session_id }),
        send: (session_id: string, message: GroupPromptInput) =>
          call<Awaited<ReturnType<GroupSessionResources['send']>>>('send', { session_id, message }),
        rename: (session_id: string, title: string) => call<string>('rename', { session_id, title }),
        retry_member: (session_id: string, message_id: string) => call('retry_member', { session_id, message_id }),
        stop: (session_id: string) => call('stop', { session_id }),
        respond: (session_id: string, answer: RespondSessionInteractionInput) => call('respond', { session_id, answer }),
        submit_private_question: (session_id: string, answer: RespondSessionInteractionInput) => call('submit_private_question', { session_id, answer }),
        archive: (session_id: string) => call('archive', { session_id }),
        archived: () => call<GroupSessionSummary[]>('archived'),
        clean_archive: () => call<number>('clean_archive'),
        remove: (session_id: string) => call('remove', { session_id }),
      };
    },
    ...group_queries.proxy((path, input) => this.local_management().call(path, input)),
    create: (input: GroupInput): ReturnType<GroupResources['save']> =>
      this.local_management().call('group.create', { ...input }, { timeout_ms: 130000 }) as ReturnType<GroupResources['save']>,
    update: (id: string, input: GroupInput & {
      /** 打开编辑器时读取的群定义版本，避免覆盖并发修改。 */
      if_revision?: string;
    }): ReturnType<GroupResources['save']> =>
      this.local_management().call('group.update', { ...input, id }, { timeout_ms: 130000 }) as ReturnType<GroupResources['save']>,
    remove: (id: string, if_revision?: string): Promise<boolean> =>
      this.local_management().call('group.remove', { id, if_revision }, { timeout_ms: 130000 }) as Promise<boolean>,
  };

  private agent_reference(info: RemoteCityAgentInfo): CityAgent {
    return { ...info, sessions: this.agent_sessions(info.id) };
  }

  private agent_source(id: string) {
    this.assert_ready();
    const source = this.#local ?? this.#remote?.agent_core(id) ?? this.#core?.agents.get(id);
    if (!source) throw new ResourceError('resource_not_found', 'Agent is unavailable', 3);
    return source;
  }

  private session_refs(id: string) {
    return session_refs(id, this.#lifetime.signal, () => this.agent_source(id));
  }

  private agent_sessions(id: string): CityAgent['sessions'] {
    return city_sessions(id, this.agent_source(id), this.#lifetime.signal, this.session_refs(id), this.#core);
  }

  /** 监听本机资源和会话目录。断线不重放；重新订阅后应重新读取当前目录。 */
  async watch(changes: (change: import('../local/resources/types/ResourceChange.js').CityChange) => void | Promise<void>, on_close: (error: Error) => void): Promise<() => void> {
    return this.local_management().watch({}, { changes, on_close });
  }

  private local_management() {
    this.assert_ready();
    if (!this.#local) throw new ResourceError('capability_missing', 'Local City management requires a local connection', 5);
    return this.#local;
  }

  /** 服务连接目录只返回公开资料，登录凭据由宿主持有。 */
  readonly town = {
    connections: {
      list: async (options: TownConnectionListOptions = {}): Promise<TownConnection[]> => {
        const result = await this.local_management().call('town.connection.list', {
          include_removed: options.include_removed === true,
        }) as { /** 按登记顺序返回的连接。 */ items: TownConnection[] };
        return result.items;
      },
      accounts: async (downtown_id: string): Promise<TownAccount[]> =>
        await this.local_management().call('town.connection.accounts', { downtown_id }) as TownAccount[],
      add: async ({ url, name }: TownConnectionInput): Promise<TownConnection> =>
        await this.local_management().call('town.connection.add', { url, name }) as TownConnection,
      rename: async (downtown_id: string, name: string, revision?: number): Promise<void> => {
        await this.local_management().call('town.connection.rename', { downtown_id, name, revision });
      },
      remove: async (downtown_id: string, revision?: number): Promise<void> => {
        await this.local_management().call('town.connection.remove', { downtown_id, revision });
      },
      restore: async (downtown_id: string, revision?: number): Promise<void> => {
        await this.local_management().call('town.connection.restore', { downtown_id, revision });
      },
      delete_disabled: async (downtown_id: string, revision: number): Promise<void> => {
        await this.local_management().call('town.connection.delete_disabled', { downtown_id, revision });
      },
    },
  };

  /** 编辑本机全局环境文件。原始内容只交给受信编辑器，不纳入事件。 */
  readonly config = {
    env: {
      read: async (): Promise<string> => await this.local_management().call('config.env.read') as string,
      replace: async (raw: string, if_raw: string): Promise<string> =>
        await this.local_management().call('config.env.replace', { raw, if_raw }) as string,
    },
  };

  private async workspace_request<K extends 'register' | 'initialize' | 'update' | 'remove'>(
    method: K, input: Record<string, unknown>,
  ): Promise<Awaited<ReturnType<WorkspaceResources[K]>>> {
    this.assert_ready();
    if (!this.#local) throw new ResourceError('capability_missing', 'Workspace management requires a local connection', 5);
    return await this.#local.call(`workspace.${method}`, input, { timeout_ms: 130000 }) as Awaited<ReturnType<WorkspaceResources[K]>>;
  }

  /** list 只返回摘要；本机登记操作与宿主使用相同的参数和返回类型。 */
  readonly workspaces: Pick<WorkspaceResources, 'catalog' | 'register' | 'initialize' | 'update' | 'remove'> & {
    /** 仅返回可用 Workspace 的标识和名称，不包含本机路径。 */
    list(): Promise<Array<{
      /** Workspace 唯一标识。 */ id: string;
      /** Workspace 展示名称，未设置时为 undefined。 */ name: string | undefined;
    }>>;
  } = {
    ...workspace_queries.proxy((path, input) => this.local_management().call(path, input, { timeout_ms: 130000 })),
    register: (path, name, source, options) =>
      this.workspace_request('register', { path, name, source, initialize_dependencies: options?.initialize_dependencies, confirmed_prompt: options?.confirmed_prompt }),
    initialize: (id: string) => this.workspace_request('initialize', { id }),
    update: (id, input, if_revision) =>
      this.workspace_request('update', { id, name: input.name, manager_agent_id: input.manager_agent_id, if_revision }),
    remove: (id: string, if_revision?: string) => this.workspace_request('remove', { id, if_revision }),
    list: async () => {
      this.assert_ready();
      const items: readonly { /** 项目标识。 */ id: string; /** 展示名可省略。 */ name?: string }[] | null = this.#core ? this.host.workspaces.list() : await this.#directory.list_workspaces();
      if (!items) throw Object.assign(Error('Workspace directory unavailable'), { status: 404 });
      return items.map(({ id, name }) => ({ id, name }));
    },
  };

  /** 实际运行的 Block 快照，与可安装的 Block 来源目录分开。 */
  readonly blocks: ProjectManagement & { /** 查询所有实际注册的 Block。 */ list(): Promise<BlockSnapshot[]> } = {
    ...project_client(async (method, input) => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Block management is unavailable', 5);
      if (this.#local) return this.#local.call(`city.blocks.${method}`, input, { timeout_ms: 130000 });
      return this.host.manage_project(method, input);
    }),
    list: async (): Promise<BlockSnapshot[]> => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Block discovery is unavailable', 5);
      if (this.#local) return await this.#local.call('city.blocks') as BlockSnapshot[];
      return this.host.blocks.snapshots();
    },
  };

  /** 只有创建者能开放自己的 HTTP 监听器。 */
  async http(options: Parameters<CityCore['http']>[0]) {
    if (!this.#creation) throw new ResourceError('capability_missing', 'Only the City owner can listen', 5);
    await this.start();
    return this.host.http(options);
  }

  /** 停止请求严格绑定当前实例。远端没有授权的管理接口时拒绝执行。 */
  async stop(): Promise<void> {
    if (this.#closing) return this.#closing;
    if (this.#remote) throw new ResourceError('capability_missing', 'HTTP City shutdown is unavailable', 5);
    this.#stopping ??= this.stop_target().finally(() => { this.#stopping = undefined; });
    return this.#stopping;
  }

  private async stop_target(): Promise<void> {
    if (this.#starting) await this.#starting;
    if (this.#root) await stop_local_city(this.#root, this.#local);
    await this.close();
  }

  /** 只释放本对象的资源，连接关闭不会停止其他进程。 */
  close(): Promise<void> {
    return this.#closing ??= this.release();
  }

  private async release(): Promise<void> {
    this.#lifetime.abort(new Error('City is closed'));
    await this.#starting?.catch(() => undefined);
    await (this.#local ?? this.#remote ?? this.#core)?.close();
  }

  private assert_ready(): void {
    this.assert_open();
    if (!this.#ready) throw new Error('Call city.start() first');
  }

  private assert_open(): void {
    if (this.#closing) throw new Error('City is closed');
  }
}
