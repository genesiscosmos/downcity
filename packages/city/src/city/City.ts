/** City 公共入口。自建对象拥有执行资源，连接对象仅持有本次访问的客户端。 */

import { agent_main_workspace_owner } from '../workspace/WorkspaceIdentity.js';
import type { ArchiveAddress, SessionArchives } from '../local/resources/SessionArchives.js';
import { desktop_events, desktop_preferences, remote_settings, agent_queries } from '../local/resources/DirectoryQueries.js';
import { group_client } from './GroupClient.js';
import { town_client } from './TownClient.js';
import { workspace_client } from './WorkspaceClient.js';
import type { ResourceBinding } from './ResourceAccess.js';
import { block_client } from './BlockClient.js';
import { directory_client, direct_directory, records, direct_records, project } from './rpc/Registry.js';
import { city_token_permissions } from '../local/types/CityToken.js';
import { Project, project_file_limit, capability_snapshot, local_directory_methods, type RecordReader } from './rpc/Resources.js';
import { rpc_operation, type Call } from './rpc/Kernel.js';
import { city_sessions } from './CitySessions.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import { CityCore } from './runtime/CityCore.js';
import type { CityOptions, CityCreateOptions, CityEndpointOptions, CityStatus } from './types/CityOptions.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { RemoteCity } from '../remote/RemoteCity.js';
import { local_endpoint } from '../local/process/Endpoint.js';
import { connect_local_city, local_status, stop_local_city } from '../local/process/LocalProcess.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';
import type { CityTokenConfig, CityTokenSummary, IssuedCityToken } from '../local/types/CityToken.js';
import type { AgentResources } from '../local/resources/AgentResources.js';

import { describe_agent } from './CityDirectory.js';

/** 一个对象固定指向一个目标。连接与运行实例分别关闭。 */
class City {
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

  /** 目标在构造时确定，不依赖连接是否已就绪。 */
  get mode(): 'owned' | 'local' | 'remote' {
    return this.#creation ? 'owned' : this.#remote ? 'remote' : 'local';
  }

  /** 自建宿主的模型服务。 */
  get models() { return this.host.models; }

  /** 创建者指定的名称，连接时不推测远端名称。 */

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
    throw new ResourceError('host_unreachable', 'City transport unavailable', 5);
  };

  readonly #connected_directory = directory_client(this.#call);
  readonly #host_directory = direct_directory({
    groups: async () => this.host.groups.list(),
    services: async () => (await this.host.town.services.list()).items,
    agents: async () => this.host.agents.list(),
    agent: async id => this.host.agents.get(id),
    workspaces: async () => this.host.workspaces.list(),
    create_agent: async input => this.host.register_agent(input),
  });

  get #directory() {
    this.assert_ready();
    return this.#core ? this.#host_directory : this.#connected_directory;
  }

  /** 返回当前授权的展示快照，每次重新查询。管理身份只来自本机通道，不能由远程结果声明。 */
  async capabilities() {
    this.assert_ready();
    if (this.#remote) return capability_snapshot(false, await this.#directory.capabilities());
    return capability_snapshot(!!this.#local, {
      session_methods: [...this.#local?.session_methods ?? []],
      available_methods: local_directory_methods(this.#local?.available_methods),
      permissions: [...city_token_permissions],
      workspaces: (await this.workspaces.list()).map(item => item.id).filter(id => agent_main_workspace_owner(id) === undefined),
      records: [],
    });
  }

  /** 连接绑定的应用记录入口，不暴露 Provider 或文件路径。 */
  readonly storage = {
    /** 只创建作用域引用；每次查询都检查连接状态并在宿主重新绑定。 */
    scope: (scope: string): {
      /** 已绑定的应用作用域，不表示已授权。 */ readonly id: string;
      /** 当前应用内分别授权的记录读写。 */ readonly records: RecordReader;
    } => {
      this.assert_ready();
      const reader = this.#core ? direct_records(scope, id => {
        this.assert_ready();
        return this.host.sdk_records(id);
      }) : records.proxy(scope, this.#call);
      return Object.freeze({ id: scope, records: reader });
    },
  };

  /** list 仅返回公共目录；登记摘要与编辑定义要求本机连接。 */
  readonly agents = {
    /** 预检与恢复只查询宿主保存的事实，删除通过 remove 提交。 */
    deletion: {
      inspect: async (id: string) => this.#access.request('agent.deletion.inspect', { id }) as ReturnType<AgentResources['deletion']['inspect']>,
      result: async (id: string, operation_id: string) => this.#access.request('agent.deletion.result', { id, operation_id }) as ReturnType<AgentResources['deletion']['operation_result']>,
    },
    ...agent_queries.proxy((path, input) => this.local_management().call(path, input)),
    list: async (): Promise<RemoteCityAgentInfo[]> => this.#directory.list_agents(),
    get: async (id: string): Promise<CityAgent | null> => {
      require_agent_id(id);
      const info = await this.#directory.get_agent(id);
      return info ? this.agent_reference(info) : null;
    },
    /** 已知 ID 时只构造地址，调用公开方法时才解析当前资源。 */
    ref: (id: string): {
      /** 本连接内的 Agent 地址，不代表已确认存在。 */
      readonly id: string;
      /** 延迟到调用时解析的公开会话方法。 */
      readonly sessions: CityAgent['sessions'];
    } => {
      this.assert_ready();
      require_agent_id(id);
      return { id, sessions: this.agent_sessions(id) };
    },
    create: async (input: CityAgentInput): Promise<CityAgent> => {
      this.assert_ready();
      const { id, name, description = '', ...settings } = input;
      if (!name.trim()) throw new TypeError('Agent name is required');
      if (this.#local) {
        const { agent, summary } = await this.#local.call('agent.create', { ...input }, { timeout_ms: 130000 }) as Awaited<ReturnType<AgentResources['create']>>;
        return { ...this.agent_reference(describe_agent({ ...agent, id: agent.agent_id })), summary };
      }
      require_agent_id(id);
      if (Object.keys(settings).length) throw new ResourceError('capability_missing', 'Agent settings require a local connection', 5);
      return this.agent_reference(await this.#directory.create_agent(id, name, description));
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

  /** 本机归档管理，清理仅针对用户确认过的归档版本。 */
  readonly archives = {
    list: () => this.local_management().call('session.archives', {}) as ReturnType<SessionArchives['list']>,
    messages: (entry: ArchiveAddress, before?: string) => this.local_management().call('session.archive_messages', { entry, before }) as ReturnType<SessionArchives['messages']>,
    restore: (entry: ArchiveAddress) => this.local_management().call('session.restore_archive', { entry }) as ReturnType<SessionArchives['restore']>,
    clean: (entries: readonly ArchiveAddress[]) => this.local_management().call('session.clean_selection', { entries }, { timeout_ms: 130000 }) as ReturnType<SessionArchives['clean']>,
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

  /** 领域客户端仅在实际调用时解析连接，注册阶段不读取宿主。 */
  readonly #access = {
    resolve: async <T>(binding: ResourceBinding<T>): Promise<T> => {
      this.assert_ready();
      if (this.#core && binding.direct) return binding.direct(this.#core);
      if (this.#local && binding.managed) return binding.managed(this.#local);
      if (!this.#core && binding.published) return binding.published(this.#call);
      throw new ResourceError('capability_missing', 'Operation unavailable on this connection', 5);
    },
    directory: () => this.#directory,
    project: (id: string) => this.#core ? project.direct(id, async address => {
      this.assert_ready();
      return new Project(address, {
        read_action: (agent, workspace, block, action, payload) =>
          this.host.read_project_action(agent, workspace, block, action, payload, () => this.assert_ready()),
        read_file: async (workspace, name) => {
          const files = this.host.workspaces.get(workspace)?.files;
          if (!files?.read_file_bounded) throw new ResourceError('capability_missing', 'Bounded file reads unavailable', 5);
          return Buffer.from(await files.read_file_bounded(name, project_file_limit)).toString('base64');
        },
      });
    }) : project.proxy(id, this.#call),
    management: () => this.local_management(),
    query: (method: string, input?: Record<string, unknown>) => this.local_management().call(method, input),
    request: (method: string, input: Record<string, unknown>) =>
      this.local_management().call(method, input, { timeout_ms: 130000 }),
  };

  /** 本机群组定义与会话摘要。每个客户端独立维护当前选中的会话。 */
  readonly groups = group_client(this.#access);

  private agent_reference(info: RemoteCityAgentInfo): CityAgent {
    return { ...info, sessions: this.agent_sessions(info.id) };
  }

  private agent_source(id: string) {
    this.assert_ready();
    const source = this.#local ?? this.#remote?.agent_core(id) ?? this.#core?.agents.get(id);
    if (!source) throw new ResourceError('resource_not_found', 'Agent is unavailable', 3);
    return source;
  }

  private agent_sessions(id: string): CityAgent['sessions'] {
    return city_sessions(id, () => this.agent_source(id), this.#lifetime.signal, this.#call, this.#core);
  }

  /** 监听本机资源和会话目录。断线不重放；重新订阅后应重新读取当前目录。 */
  async watch(changes: (change: import('../local/resources/types/ResourceChange.js').CityChange) => void | Promise<void>, on_close: (error: Error) => void, desktop = false): Promise<() => void> {
    return this.local_management().watch({ desktop }, { changes, on_close });
  }

  private local_management() {
    this.assert_ready();
    if (!this.#local) throw new ResourceError('capability_missing', 'Local City management requires a local connection', 5);
    return this.#local;
  }

  /** 服务连接目录只返回公开资料，登录凭据由宿主持有。 */
  readonly town = town_client(this.#access);

  /** 编辑本机全局环境文件。原始内容只交给受信编辑器，不纳入事件。 */
  readonly config = {
    desktop: desktop_events.proxy((method, input) => this.#access.request(method, input)),
    ...desktop_preferences.proxy((method, input) => this.#access.request(method, input)),
    remote: remote_settings.proxy((method, input) => this.#access.request(method, input)),
    /** 本机管理连接使用宿主现有配置事务；仅签发动作返回一次明文。 */
    tokens: {
      list: async () => this.#access.request('config.token.list', {}) as Promise<CityTokenSummary[]>,
      create: async (config: CityTokenConfig) => this.#access.request('config.token.create', { config }) as Promise<IssuedCityToken>,
      update: async (token_id: string, config: CityTokenConfig) => this.#access.request('config.token.update', { token_id, config }) as Promise<CityTokenSummary>,
      regenerate: async (token_id: string) => this.#access.request('config.token.regenerate', { token_id }) as Promise<IssuedCityToken>,
      remove: async (token_id: string) => this.#access.request('config.token.remove', { token_id }) as Promise<{ /** 已移除的 Token 标识。 */ deleted: string }>,
    },
    env: {
      read: async (): Promise<string> => await this.local_management().call('config.env.read') as string,
      replace: async (raw: string, if_raw: string): Promise<string> =>
        await this.local_management().call('config.env.replace', { raw, if_raw }) as string,
    },
  };

  /** list 只返回摘要；本机登记操作与宿主使用相同的参数和返回类型。 */
  readonly workspaces = workspace_client(this.#access);

  /** 实际运行的 Block 快照，与可安装的 Block 来源目录分开。 */
  readonly blocks = block_client(this.#access);

  /** 只有创建者能开放自己的 HTTP 监听器。 */
  async http(options: Parameters<CityCore['http']>[0]) {
    if (!this.#creation) throw new ResourceError('capability_missing', 'Only the City owner can listen', 5);
    await this.start();
    return this.host.http(options);
  }

  /** 停止请求严格绑定当前实例。远端没有授权的管理接口时拒绝执行。 */
  async stop(expected_instance?: string): Promise<void> {
    if (this.#closing) return this.#closing;
    if (this.#remote) throw new ResourceError('capability_missing', 'HTTP City shutdown is unavailable', 5);
    this.#stopping ??= this.stop_target(expected_instance).finally(() => { this.#stopping = undefined; });
    return this.#stopping;
  }

  private async stop_target(expected_instance?: string): Promise<void> {
    if (this.#starting) await this.#starting;
    if (this.#root) await stop_local_city(this.#root, this.#local, expected_instance);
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
    if (this.#closing) throw new ResourceError('client_closed', 'City is closed', 5);
  }
}

/** 共享业务接口，装配、监听和生命周期按目标分别开放。 */
type SharedCity = Omit<City, 'mode' | 'host' | 'models' | 'http' | 'watch' | 'start' | 'stop'>;

/** 进程内创建的实例，调用者拥有执行核心。 */
export type OwnedCity = SharedCity & Pick<City, 'host' | 'models' | 'http'> & {
  /** 由构造参数中的 name 确定。 */
  readonly mode: 'owned';
  /** 初始化当前执行核心。 */
  start(): Promise<void>;
  /** 关闭当前执行核心。 */
  stop(): Promise<void>;
};

/** 本机目录连接，支持进程管理和变更监听。 */
export type LocalCity = SharedCity & Pick<City, 'start' | 'watch' | 'stop'> & {
  /** 默认目录或显式本机路径。 */
  readonly mode: 'local';
};

/** HTTP(S) 客户端只管理自身连接。 */
export type RemoteCityConnection = SharedCity & {
  /** 由 HTTP(S) 地址确定。 */
  readonly mode: 'remote';
  /** 远端只检查连接；动态目标也必须先收窄才能传入本机启动器。 */
  start(launch_local?: never): Promise<void>;
};

/** 未知来源时按 mode 收窄。 */
type CityEntry = OwnedCity | LocalCity | RemoteCityConnection;

/** 只对明确的路径和 URL 推断模式，动态字符串必须检查实际目标。 */
type ConnectionFor<E extends string> = E extends `/${string}` | `.${string}` | `~${string}` | `\\${string}`
  ? LocalCity
  : Lowercase<E> extends `http://${string}` | `https://${string}` ? RemoteCityConnection
  : LocalCity | RemoteCityConnection;

/** 同一个构造函数和原型；签名只公开当前目标支持的操作。 */
const CityEntry = City as unknown as {
  /** 默认连接本机目录。 */
  new(options?: undefined): LocalCity;
  /** 传入名称时创建进程内宿主。 */
  new(options: CityCreateOptions): OwnedCity;
  /** 保留地址字面量以推断连接模式。 */
  new<E extends string>(options: CityEndpointOptions & {
    /** 用户指定的目录或 HTTP(S) 根地址。 */
    endpoint: E;
  }): ConnectionFor<E>;
  /** 接受尚未区分来源的配置。 */
  new(options?: CityOptions): CityEntry;
};

export { CityEntry as City };
