/** 宿主资源服务装配，复用当前 City 和仓储。 */
import { require_project_directory } from './AgentAssembly.js';
import { create_agent_profiles } from "../../application/AgentProfiles.js";
import { ResourceService } from '../resources/ResourceService.js';
import type { ResourceCoordinator } from '../resources/ResourceCoordinator.js';
import { ResourceError } from '../resources/ResourceError.js';
import { AgentMainWorkspaces, get_agent_main_workspace_id } from './AgentMainWorkspace.js';
import { LOCAL_TOWN_CAPABILITIES, type LocalTownHost } from './LocalTownHost.js';
import type { CityCore as City } from '../../city/runtime/CityCore.js';
import type { LocalCityData, LocalHostOptions } from '../types/LocalHost.js';
import { assemble_agent, create_local_agent_model, create_local_workspace, resolve_local_agent_model, reload_workspace_env } from './AgentAssembly.js';

/** 将产品装配能力注入共用用例，门禁由宿主懒解析同时使用。 */
export function create_local_resources(data: LocalCityData, city: City, coordinator: ResourceCoordinator, town_host: LocalTownHost, agent_main_workspaces: AgentMainWorkspaces, options: LocalHostOptions, desktop: import('../resources/DesktopEvents.js').DesktopEvents): ResourceService {
  const resources: ResourceService = new ResourceService({ desktop, block_sources: data.block_sources, root_path: data.root_path, agents: data.agents,
    town: {
      capabilities: LOCAL_TOWN_CAPABILITIES,
      async dispatch(method, input) {
        const result = await town_host.dispatch(method, input);
        if (/^model_imports\.connections\.(add|remove|restore|rename|login|logout|select_account|delete_disabled)$/.test(method)) {
          // 登录结果可能包含账户信息。只从已提交记录提取目录身份与版本。
          const id = method === 'model_imports.connections.add' ? (result as { downtown_id: string }).downtown_id : String(input.downtown_id);
          const connection = data.town_connections.get(id);
          resources.invalidate({ kind: 'town', id,
            operation: !connection || connection.status === 'removed' ? 'removed' : method === 'model_imports.connections.add' ? 'created' : 'updated',
            revision: connection ? String(connection.revision) : undefined });
        }
        return result;
      },
    },
    workspaces: data.workspaces, groups: data.groups, coordinator, immutable: false,
    block_configuration_agent_ids: (block_id, config) => options.read_block_configuration_agent_ids(data.root_path, block_id, config),
    agent_references: async (agent_id) => [
      ...data.groups.list().filter((group) => group.member_agent_ids.includes(agent_id)).map((group) => ({ kind: "group", group_id: group.group_id })),
      ...data.city_tokens.list().filter((token) => token.agent_ids.includes(agent_id)).map((token) => ({ kind: "city_token", token_id: token.token_id })),
      ...await options.read_block_agent_references(data.root_path, agent_id),
    ],
    host: {
      settings: data.settings,
      local_downtowns: town_host.local,
      logins: town_host.logins,
      account_views: { repository: data.town_connections, accounts: town_host.require_sources() },
      city,
      create_agent: async (config) => assemble_agent(config, data.block_sources, city.downtown),
      resolve_model: async (model_id, config) => config ? create_local_agent_model(config, city.downtown) : model_id ? await resolve_local_agent_model(model_id, city.downtown) : undefined,
      create_workspace: config => create_local_workspace(config, data.root_path, options.create_sandbox_provider),
      resolve_workspace: async (config) => {
        coordinator.assert_available(undefined, config.workspace_id);
        const existing = city.workspaces.get(config.workspace_id);
        if (existing) {
          await require_project_directory(config);
          coordinator.assert_available(undefined, config.workspace_id);
          if (city.workspaces.get(config.workspace_id) === existing) return existing;
        }
        const workspace = await create_local_workspace(config, data.root_path, options.create_sandbox_provider);
        // 另一个请求可能在异步装配期间已完成挂载，或项目正被移除。
        try {
          coordinator.assert_available(undefined, config.workspace_id);
          return city.workspaces.get(config.workspace_id) ?? city.workspaces.add(workspace);
        } finally {
          if (city.workspaces.get(config.workspace_id) !== workspace) await workspace.dispose();
        }
      },
      resolve_chat_workspace: (agent_id) => agent_main_workspaces.require(agent_id),
      assert_workspace_idle: async (workspace_id) => {
        const shell = city.workspaces.get(workspace_id)?.shell;
        if (shell && (!shell.has_active_sessions || shell.has_active_sessions())) throw new ResourceError("resource_busy", "Workspace has active Shell processes or does not expose process status", 4);
      },
      sync_groups: () => resources.groups.sync(),
      release_agent: async (agent_id) => { resources.detach_agent(agent_id); await city.workspaces.remove(get_agent_main_workspace_id(agent_id)); },
      refresh_env: async (workspace_id) => {
        for (const workspace of city.workspaces.list()) if (!workspace_id || workspace.id === workspace_id) workspace.set_env(reload_workspace_env(workspace.path, data.root_path));
      },
      invalidate: change => resources.invalidate(change),
    },
  });
  town_host.on_login = id => resources.invalidate({ kind: 'town', id, operation: 'updated',
    revision: String(data.town_connections.get(id)?.revision) });
  return resources;
}

/** 只有调用者仍持有活跃 Session 且资源可用时才允许操作 Agent 身份。 */
export function local_agent_profiles(resources: () => ResourceService, city: () => City, coordinator: ResourceCoordinator) {
  return create_agent_profiles(() => resources().agents, ({ context }, target_agent_id) => {
    if (!context.session || !city().agents.get(context.agent.id)?.sessions.peek(context.session.id, context.session.type)) {
      throw new Error('permission_denied: live caller Session required');
    }
    coordinator.assert_available(context.agent.id, context.workspace?.id);
    if (target_agent_id) coordinator.assert_available(target_agent_id);
  });
}
