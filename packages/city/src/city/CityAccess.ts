/** 宿主与连接共享的业务视图。仅绑定已选目标，不负责创建执行核心、启动进程或释放连接。 */
import { agent_main_workspace_owner } from '../workspace/WorkspaceIdentity.js';
import type { ArchiveAddress, SessionArchives } from '../local/resources/SessionArchives.js';
import { desktop_events, desktop_preferences, remote_settings, agent_queries, deletion_queries, token_commands, environment_editor } from '../local/resources/DirectoryQueries.js';
import { group_client } from './GroupClient.js';
import { downtown_client, local_model_client } from './DowntownClient.js';
import { workspace_client } from './WorkspaceClient.js';
import type { CityTarget, ResourceBinding } from './ResourceAccess.js';
import { block_client } from './BlockClient.js';
import { city_token_permissions } from '../local/types/CityToken.js';
import { capability_snapshot, local_directory_methods, type RecordReader } from './rpc/Resources.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';
import type { AgentResources } from '../local/resources/AgentResources.js';
import { describe_agent } from './CityDirectory.js';

/** 资源引用与发起调用的宿主或客户端具有相同的有效期。 */
export class CityAccess {
  readonly #target: CityTarget;

  constructor(target: CityTarget) { this.#target = target; }

  get #directory() {
    this.#target.check();
    return this.#target.directory;
  }

  /** 返回当前授权的展示快照，每次重新查询。管理身份只来自本机通道，不能由远程结果声明。 */
  async capabilities() {
    this.#target.check();
    if (this.#target.remote_capabilities) return capability_snapshot(false, await this.#target.remote_capabilities());
    return capability_snapshot(!!this.#target.local, {
      session_methods: [...this.#target.local?.session_methods ?? []],
      available_methods: local_directory_methods(this.#target.local?.available_methods),
      permissions: [...city_token_permissions],
      workspaces: (await this.workspaces.list()).map(item => item.id).filter(id => agent_main_workspace_owner(id) === undefined),
      records: [],
    });
  }

  /** 领域客户端仅在实际调用时解析连接，注册阶段不读取宿主。 */
  readonly #access = {
    resolve: <T>(binding: ResourceBinding<T>) => this.#target.resolve(binding),
    directory: () => this.#directory,
    project: (id: string) => this.#target.project(id),
    management: () => this.local_management(),
    query: (method: string, input?: Record<string, unknown>) => this.local_management().call(method, input),
    request: (method: string, input: Record<string, unknown>) =>
      this.local_management().call(method, input, { timeout_ms: 130000 }),
  };

  /** 连接绑定的应用记录入口，不暴露 Provider 或文件路径。 */
  readonly storage = {
    /** 只创建作用域引用；每次查询都检查连接状态并在宿主重新绑定。 */
    scope: (scope: string): {
      /** 已绑定的应用作用域，不表示已授权。 */ readonly id: string;
      /** 当前应用内分别授权的记录读写。 */ readonly records: RecordReader;
    } => {
      this.#target.check();
      const reader = this.#target.records(scope);
      return Object.freeze({ id: scope, records: reader });
    },
  };

  /** list 仅返回公共目录；登记摘要与编辑定义要求本机连接。 */
  readonly agents = {
    /** 预检与恢复只查询宿主保存的事实，删除通过 remove 提交。 */
    deletion: deletion_queries.proxy(this.#access.request),
    ...agent_queries.proxy(this.#access.query),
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
      this.#target.check();
      require_agent_id(id);
      return { id, sessions: this.#target.sessions(id) };
    },
    create: async (input: CityAgentInput): Promise<CityAgent> => {
      this.#target.check();
      const { id, name, description = '', ...settings } = input;
      if (!name.trim()) throw new TypeError('Agent name is required');
      if (this.#target.local) {
        const { agent, summary } = await this.#target.local.call('agent.create', { ...input }, { timeout_ms: 130000 }) as Awaited<ReturnType<AgentResources['create']>>;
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

  /** 本机群组定义与会话摘要。每个客户端独立维护当前选中的会话。 */
  readonly groups = group_client(this.#access);

  private agent_reference(info: RemoteCityAgentInfo): CityAgent {
    return { ...info, sessions: this.#target.sessions(info.id) };
  }

  protected local_management() {
    this.#target.check();
    if (!this.#target.local) throw new ResourceError('capability_missing', 'Local City management requires a local connection', 5);
    return this.#target.local;
  }

  /** 绑定本 City 的业务视图；每次调用都需验证 City 生命周期。 */
  readonly downtown = downtown_client(this.#access, () => {
    this.#target.check();
    return this.#target.downtown?.();
  });

  protected local_models() { return local_model_client(this.#access); }

  /** 编辑本机全局环境文件。原始内容只交给受信编辑器，不纳入事件。 */
  readonly config = {
    desktop: desktop_events.proxy(this.#access.request),
    ...desktop_preferences.proxy(this.#access.request),
    remote: remote_settings.proxy(this.#access.request),
    /** 本机管理连接使用宿主现有配置事务；仅签发动作返回一次明文。 */
    tokens: token_commands.proxy(this.#access.request),
    env: environment_editor.proxy(this.#access.query),
  };

  /** list 只返回摘要；本机登记操作与宿主使用相同的参数和返回类型。 */
  readonly workspaces = workspace_client(this.#access);

  /** 实际运行的 Block 快照，与可安装的 Block 来源目录分开。 */
  readonly blocks = block_client(this.#access);
}

/** 公共业务契约直接来自业务实现，不包括宿主或连接生命周期。 */
export type CityAPI = Pick<CityAccess, keyof CityAccess>;
