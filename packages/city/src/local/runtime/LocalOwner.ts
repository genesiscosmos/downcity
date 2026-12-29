/** 本机写租约持有者共用的 City 构造入口。宿主提供界面和网络策略，存储、配置与授权绑定到同一数据根。 */
import { ResourceError } from '../resources/ResourceError.js';
import { session_control } from '../../city/transport/SessionControl.js';
import { session_commands } from '../resources/SessionOperations.js';
import { City, type OwnedCity } from '../../city/City.js';
import type { CityCreateOptions, CityHost, CityRuntimeOptions, CityBlockHost } from '../../index.js';
import type { ResourceCoordinator } from '../resources/ResourceCoordinator.js';
import type { ResourceService } from '../resources/ResourceService.js';
import type { LocalCityData } from '../types/LocalHost.js';
import { local_block_secrets } from './LocalCredentials.js';
import { local } from './LocalCityEnvironment.js';
import { resolve_local_city_id } from './LocalCityIdentity.js';
import { local_agent_profiles } from './LocalResources.js';

/** 只由已取得本机数据根的宿主调用。资源服务在 City 构造之后绑定，运行时按调用取回。 */
export function create_local_owner(input: {
  /** 当前租约下的配置和扩展目录，不需要访问 SQLite 连接。 */ data: Pick<LocalCityData, 'root_path' | 'settings' | 'city_tokens' | 'workspaces' | 'blocks' | 'block_sources'>;
  /** Agent 删除和项目变更共用的执行门禁。 */ coordinator: ResourceCoordinator;
  /** 宿主内部写配置时使用的服务。 */ resources: () => ResourceService;
  /** 公开 Agent 资料操作需要经过的额外启动门禁。 */ guarded?: () => ResourceService;
  /** 当前宿主的账号与模型服务。 */ town: CityCreateOptions['town'];
  /** 产品注入的界面能力，不能替换目录或配置存储。 */ block_host?: Omit<CityBlockHost, 'directory' | 'config' | 'secrets'>;
  /** 网络、项目解析和发行方专属应用对象。 */ runtime: Pick<CityRuntimeOptions, 'application_objects' | 'http' | 'rpc' | 'create_agent'> & Required<Pick<CityRuntimeOptions, 'resolve_workspace'>>;
}): OwnedCity {
  const { data, coordinator, resources, runtime } = input;
  const { root_path, settings } = data;
  const get_city = (): CityHost => owner.host;
  // SDK 的显式 ID 与模型工具的自动 ID 共用同一个持久化事务和登记检查。
  const register_agent = async (request: import('../../city/rpc/Resources.js').AgentIdentity | Parameters<NonNullable<CityRuntimeOptions['create_agent']>>[0]) => {
    const { agent } = await resources().agents.create({ ...request });
    const registered = get_city().agents.get(agent.agent_id);
    if (!registered) throw new Error('Created Agent was not registered in City');
    return registered;
  };
  const owner: OwnedCity = new City({
    name: 'default', city_id: resolve_local_city_id(root_path), ...local(root_path),
    models: settings.models, context_window: settings.context_window, town: {
      ...input.town,
      on_model_success(model, binding_id) {
        try { settings.record_model_success(model); }
        finally { input.town?.on_model_success?.(model, binding_id); }
      },
    },
    block_host: {
      ...input.block_host,
      secrets: local_block_secrets(root_path),
      directory: data.block_sources,
      config: block_id => ({
        path: data.blocks.config_path(block_id),
        get: () => structuredClone(data.blocks.get_config(block_id)),
        set: async config => {
          await resources().config.call('config.block.set', { block_id, config: structuredClone(config) });
        },
      }),
    },
    runtime: {
      http: {
        sessions: agent => {
          const current = () => (input.guarded ?? resources)().sessions;
          return {
            control(address) {
              return session_control({ ...address, agent }, (method, input) => current()[method](input));
            },
            commands(request, address) {
              if (address.agent !== agent) throw Error('Session unavailable');
              const principal = data.city_tokens.authorize(request.headers.get('authorization') ?? undefined, agent);
              return session_commands(current(), address, `city-token:${principal.token_id}`);
            },
            async create(request) { return (await current().create_info({ ...request, agent })).info; },
            fork: (session_id, type, options) => current().fork_info({ agent, session_id, type, message_id: options.message_id }, options),
            async archive(request, check) {
              try { return (await current().archive({ ...request, agent, session_id: request.id }, check)).root_result; }
              catch (error) {
                if (error instanceof ResourceError) throw Object.assign(new Error(error.message), error.details);
                throw error;
              }
            },
          };
        },
        read_project_file: async (request, id, path) => {
          const check = () => {
            const token = data.city_tokens.authenticate(request.headers.get('authorization') ?? undefined);
            if (!token.grants.files?.includes(id)) throw Error('File unavailable');
          };
          check();
          const content = await (input.guarded ?? resources)().workspaces.files.read_project_file(id, path);
          check();
          return content;
        },
        workspace_summaries: () => data.workspaces.list().map(({ workspace_id, name }) => ({ id: workspace_id, name })),
        ...(runtime.http ?? {
          ...data.city_tokens.http_permissions(),
          allowed_origins: ['https://remote.downcity.ai', 'http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:5174', 'http://localhost:5174'],
          authorize_agent: ({ agent, request }) => {
            try { data.city_tokens.authorize(request.headers.get('authorization') ?? undefined, agent.id); return true; }
            catch { return false; }
          },
        }),
      },
      rpc: runtime.rpc,
      application_objects: [...(runtime.application_objects ?? []), local_agent_profiles(input.guarded ?? resources, get_city, coordinator)],
      assert_resource_access: (agent_id, workspace_id) => coordinator.assert_available(agent_id, workspace_id),
      resolve_workspace: (agent, workspace_id) => {
        coordinator.assert_available(agent.id, workspace_id);
        return runtime.resolve_workspace(agent, workspace_id);
      },
      create_agent: runtime.create_agent ?? register_agent,
      register_agent,
    },
  });
  return owner;
}
