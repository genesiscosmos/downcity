/** City 公共入口。自建对象拥有执行资源，连接对象仅持有本次访问的客户端。 */
import { project_client, type ProjectManagement } from '../power/projects/ProjectManagement.js';
import { Agent } from '@downcity/agent';
import { city_sessions } from './CitySessions.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import { CityCore } from './runtime/CityCore.js';
import type { CityOptions, CityCreateOptions, CityStatus } from './types/CityOptions.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { RemoteCity } from '../remote/RemoteCity.js';
import { local_endpoint } from '../local/process/Endpoint.js';
import { connect_local_city, local_status, stop_local_city } from '../local/process/LocalProcess.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';
import type { PowerSnapshot } from '../power/types/PowerRuntime.js';
import type { WorkspaceResources } from '../local/resources/WorkspaceResources.js';
import type { AgentResources } from '../local/resources/AgentResources.js';

/** 所有公共查询只返回可传输的字段，避免泄漏 Agent 实例和指令。 */
function describe_agent({ id, name, role, description }: RemoteCityAgentInfo): RemoteCityAgentInfo {
  return { id, name, ...(role ? { role: [...role] } : {}), description };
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

  /** 启动或复用一次连接。启动失败后允许重试。 */
  async start(): Promise<void> {
    this.assert_open();
    if (this.#ready) return;
    this.#starting ??= this.open().finally(() => { this.#starting = undefined; });
    await this.#starting;
  }

  private async open(): Promise<void> {
    if (this.#creation) await this.host.powers.settled();
    else if (this.#remote) await this.#remote.agents.list();
    else this.#local = await connect_local_city(this.#root!);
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

  /** 各种来源共用的 Agent 公开目录。 */
  readonly agents = {
    list: async (): Promise<RemoteCityAgentInfo[]> => {
      this.assert_ready();
      if (this.#remote) return (await this.#remote.agents.list()).map(describe_agent);
      if (this.#local) {
        const result = await this.#local.call('agent.list') as ReturnType<AgentResources['list']>;
        return result.items.map(item => describe_agent({ ...item, id: item.agent_id }));
      }
      return this.host.agents.list().map(describe_agent);
    },
    get: async (id: string): Promise<CityAgent | null> => {
      const info = (await this.agents.list()).find(agent => agent.id === id);
      return info ? this.agent_reference(info) : null;
    },
    create: async ({ id, name, description = '' }: CityAgentInput): Promise<CityAgent> => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Agent creation is unavailable', 5);
      require_agent_id(id);
      if (!name.trim()) throw new TypeError('Agent name is required');
      if (this.#local) {
        const { agent } = await this.#local.call('agent.create', { id, name, description }) as Awaited<ReturnType<AgentResources['create']>>;
        return this.agent_reference(describe_agent({ ...agent, id: agent.agent_id }));
      }
      return this.agent_reference(describe_agent(this.host.agents.add(new Agent({ id, name, description }))));
    },
  };

  private agent_reference(info: RemoteCityAgentInfo): CityAgent {
    this.assert_ready();
    const source = this.#local ?? this.#remote?.resolve_agent(info) ?? this.#core?.agents.get(info.id);
    if (!source) throw new ResourceError('resource_not_found', 'Agent is unavailable', 3);
    return { ...info, sessions: city_sessions(info.id, source, this.#lifetime.signal, this.#core) };
  }

  /** 仅列出项目摘要，避免向调用方传递本机 Shell、路径或凭据。 */
  readonly workspaces = {
    list: async () => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Workspace discovery is unavailable', 5);
      if (this.#local) {
        const result = await this.#local.call('workspace.list') as Awaited<ReturnType<WorkspaceResources['list']>>;
        return result.items.map(({ workspace_id, name }) => ({ id: workspace_id, name }));
      }
      return this.host.workspaces.list().map(({ id, name }) => ({ id, name }));
    },
  };

  /** 实际运行的 Power 快照，与可安装的 Power 来源目录分开。 */
  readonly powers: ProjectManagement & { /** 查询所有实际注册的 Power。 */ list(): Promise<PowerSnapshot[]> } = {
    ...project_client(async (method, input) => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Power management is unavailable', 5);
      if (this.#local) return this.#local.call(`city.powers.${method}`, input, { timeout_ms: 130000 });
      return this.host.manage_project(method, input);
    }),
    list: async (): Promise<PowerSnapshot[]> => {
      this.assert_ready();
      if (this.#remote) throw new ResourceError('capability_missing', 'HTTP Power discovery is unavailable', 5);
      if (this.#local) return await this.#local.call('city.powers') as PowerSnapshot[];
      return this.host.powers.snapshots();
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
