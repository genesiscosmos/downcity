/** 宿主与连接共享的业务视图。仅绑定已选目标，不负责创建执行核心、启动进程或释放连接。 */
import { agent_main_workspace_owner } from '../workspace/WorkspaceIdentity.js';
import type { ArchiveAddress, SessionArchives } from '../local/resources/SessionArchives.js';
import { desktop_events, desktop_preferences, remote_settings, agent_queries } from '../local/resources/DirectoryQueries.js';
import { group_client } from './GroupClient.js';
import { downtown_client, local_model_client } from './DowntownClient.js';
import { workspace_client } from './WorkspaceClient.js';
import type { ResourceBinding } from './ResourceAccess.js';
import { block_client } from './BlockClient.js';
import { directory_client, direct_directory, records, direct_records, project } from './rpc/Registry.js';
import { city_token_permissions } from '../local/types/CityToken.js';
import { Project, project_file_limit, capability_snapshot, local_directory_methods, type RecordReader } from './rpc/Resources.js';
import { rpc_operation, type Call } from './rpc/Kernel.js';
import { city_sessions } from './CitySessions.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import type { CityCore } from './runtime/CityCore.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import type { RemoteCity } from '../remote/RemoteCity.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';
import type { CityTokenConfig, CityTokenSummary, IssuedCityToken } from '../local/types/CityToken.js';
import type { AgentResources } from '../local/resources/AgentResources.js';
import { describe_agent } from './CityDirectory.js';

/** 资源引用与发起调用的宿主或客户端具有相同的有效期。 */
export class CityAccess {
  readonly #local?: LocalHostClient;
  readonly #remote?: RemoteCity;
  readonly #owner?: () => CityCore;

  constructor(target: LocalHostClient | RemoteCity | (() => CityCore),
    private readonly signal: AbortSignal, private readonly assert_ready: () => void) {
    if (typeof target === 'function') this.#owner = target;
    else if ('agent_core' in target) this.#remote = target;
    else this.#local = target;
  }

  get #core() { return this.#owner?.(); }

  /** 所有公开视图共用连接选择，引用不会延长连接的生命周期。 */
  readonly #call: Call = async input => {
    this.assert_ready();
    if (this.#remote) return this.#remote.rpc(input);
    if (this.#local) return this.#local.call(rpc_operation, input);
    throw new ResourceError('host_unreachable', 'City transport unavailable', 5);
  };

  readonly #connected_directory = directory_client(this.#call);
  readonly #host_directory = direct_directory({
    groups: async () => this.#core!.groups.list(),
    services: async () => (await this.#core!.downtown.services.list()).items,
    agents: async () => this.#core!.agents.list(),
    agent: async id => this.#core!.agents.get(id),
    workspaces: async () => this.#core!.workspaces.list(),
    create_agent: async input => this.#core!.register_agent(input),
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
        return this.#core!.sdk_records(id);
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
          this.#core!.read_project_action(agent, workspace, block, action, payload, () => this.assert_ready()),
        read_file: async (workspace, name) => {
          const files = this.#core!.workspaces.get(workspace)?.files;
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
    return city_sessions(id, () => this.agent_source(id), this.signal, this.#call, this.#core);
  }

  protected local_management() {
    this.assert_ready();
    if (!this.#local) throw new ResourceError('capability_missing', 'Local City management requires a local connection', 5);
    return this.#local;
  }

  /** 绑定本 City 的业务视图；每次调用都需验证 City 生命周期。 */
  readonly downtown = downtown_client(this.#access, () => {
    this.assert_ready();
    return this.#core?.downtown;
  });

  protected local_models() { return local_model_client(this.#access); }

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
}

/** 本机观察能力只能从本机连接取得。 */
export class LocalAccess extends CityAccess {
  readonly mode = 'local';
  readonly model_imports = this.local_models();
  /** 监听本机资源和会话目录。断线不重放；重新订阅后应重新读取当前目录。 */
  async watch(changes: (change: import('../local/resources/types/ResourceChange.js').CityChange) => void | Promise<void>, on_close: (error: Error) => void, desktop = false): Promise<() => void> {
    return this.local_management().watch({ desktop }, { changes, on_close });
  }
}

/** 远端视图没有本机观察或进程管理入口。 */
export class RemoteAccess extends CityAccess {
  readonly mode = 'remote';
}

/** 公共业务契约直接来自业务实现，不包括宿主或连接生命周期。 */
export type CityAPI = Pick<CityAccess, keyof CityAccess>;
