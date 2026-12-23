/** 宿主资源服务装配，复用当前 City 和仓储。 */
import { format_model_source } from '@downcity/type';
import { create_agent_profiles } from "../../application/AgentProfiles.js";
import { ResourceService } from '../resources/ResourceService.js';
import type { ResourceCoordinator } from '../resources/ResourceCoordinator.js';
import { ResourceError } from '../resources/ResourceError.js';
import type { GroupRepository } from '../repositories/GroupRepository.js';
import { AgentMainWorkspaces, get_agent_main_workspace_id } from './AgentMainWorkspace.js';
import { LOCAL_TOWN_CAPABILITIES, type LocalTownHost } from './LocalTownHost.js';
import { Group, type GroupOptions } from '@downcity/agent';
import type { CityCore as City } from '../../city/runtime/CityCore.js';
import type { LocalCityData, LocalHostOptions } from '../types/LocalHost.js';
import { assemble_agent, create_local_agent_model, create_local_workspace, resolve_local_agent_model, reload_workspace_env } from './AgentAssembly.js';

/** 将产品装配能力注入共用用例，门禁由宿主懒解析同时使用。 */
export function create_local_resources(data: LocalCityData, city: City, coordinator: ResourceCoordinator, town_host: LocalTownHost, agent_main_workspaces: AgentMainWorkspaces, options: LocalHostOptions): ResourceService {
  return new ResourceService({ power_sources: data.power_sources, root_path: data.root_path, agents: data.agents,
    town: { capabilities: LOCAL_TOWN_CAPABILITIES, dispatch: (method, input) => town_host.dispatch(method, input) },
    workspaces: data.workspaces, groups: data.groups, coordinator, immutable: false,
    power_configuration_agent_ids: (power_id, config) => options.read_power_configuration_agent_ids(data.root_path, power_id, config),
    agent_references: async (agent_id) => [
      ...data.groups.list().filter((group) => group.member_agent_ids.includes(agent_id)).map((group) => ({ kind: "group", group_id: group.group_id })),
      ...data.city_tokens.list().filter((token) => token.agent_ids.includes(agent_id)).map((token) => ({ kind: "city_token", token_id: token.token_id })),
      ...await options.read_power_agent_references(data.root_path, agent_id),
    ],
    host: {
      city,
      create_agent: async (config) => assemble_agent(config, data.power_sources, city.town),
      resolve_model: async (model_id, config) => config ? create_local_agent_model(config, city.town) : model_id ? await resolve_local_agent_model(model_id, city.town) : undefined,
      resolve_workspace: async (config) => {
        coordinator.assert_available(undefined, config.workspace_id);
        const existing = city.workspaces.get(config.workspace_id);
        if (existing) return existing;
        const workspace = await create_local_workspace(config, data.root_path, options.create_sandbox_provider);
        city.workspaces.add(workspace);
        return workspace;
      },
      resolve_chat_workspace: (agent_id) => agent_main_workspaces.require(agent_id),
      assert_workspace_idle: async (workspace_id) => {
        const shell = city.workspaces.get(workspace_id)?.shell;
        if (shell && (!shell.has_active_sessions || shell.has_active_sessions())) throw new ResourceError("resource_busy", "Workspace has active Shell processes or does not expose process status", 4);
      },
      sync_groups: () => sync_local_groups(data.groups, city),
      release_agent: async (agent_id) => { await city.workspaces.remove(get_agent_main_workspace_id(agent_id)); },
      refresh_env: async (workspace_id) => {
        for (const workspace of city.workspaces.list()) if (!workspace_id || workspace.id === workspace_id) workspace.set_env(reload_workspace_env(workspace.path, data.root_path));
      },
      invalidate: () => {},
    },
  });
}

/** 将 SQLite 成员登记投影到 City；空组也保留运行时历史入口。 */
export async function sync_local_groups(groups: GroupRepository, city: City): Promise<void> {
  for (const config of groups.list()) {
    const members = config.member_agent_ids.flatMap(id => { const agent = city.agents.get(id); return agent ? [agent] : []; });
    const existing = city.groups.get(config.group_id);
    const model = config.model;
    const decision = model ? { source: format_model_source(model), binding_id: config.binding_id } : model;
    const previous = existing?.models.own('decision');
    if (existing && existing.name === config.name && (existing.instruction ?? '') === config.instruction
      && (decision ? previous?.source === decision.source && previous.binding_id === decision.binding_id : previous === decision)
      && existing.members.length === members.length && existing.members.every((agent, index) => agent === members[index])) continue;
    const definition: Omit<GroupOptions, "id"> = {
      name: config.name, instruction: config.instruction, members,
      models: { decision },
    };
    if (existing) await existing.update_definition(definition);
    else city.groups.add(new Group({ id: config.group_id, ...definition }));
  }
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
