/** CLI 宿主资源服务装配，复用当前 City/Repository；不拥有宿主启动或停止权限。 */
import { ResourceService, create_agent_lifecycle_owner, create_shell_agent_owner, collect_power_agent_owners, ResourceCoordinator, ResourceError, GroupRepository, AgentMainWorkspaces, get_agent_main_workspace_id } from "@downcity/city/local";
import type { CliTownHost } from "../runtime/CliTownHost.js";
import { CLI_TOWN_CAPABILITIES } from "../runtime/CliTownHost.js";
import { read_power_agent_references, create_builtin_agent_reference_owners, read_power_configuration_agent_ids } from "@downcity/powers";
import type { City } from "@downcity/city";
import type { CliLocalData } from "../runtime/LocalData.js";
import { create_cli_agent, create_cli_agent_model, create_cli_workspace, resolve_cli_agent_model, reload_cli_workspace_env } from "../runtime/AgentAssembly.js";

/** 将产品装配能力注入共用用例，门禁由宿主懒解析同时使用。 */
export function create_cli_resources(data: CliLocalData, city: City, coordinator: ResourceCoordinator, town_host: CliTownHost, agent_main_workspaces: AgentMainWorkspaces): ResourceService {
  return new ResourceService({ power_sources: data.power_sources, root_path: data.root_path, agents: data.agents,
    town: { capabilities: CLI_TOWN_CAPABILITIES, dispatch: (method, input) => town_host.dispatch(method, input) },
    workspaces: data.workspaces, coordinator, immutable: false,
    power_configuration_agent_ids: (power_id, config) => read_power_configuration_agent_ids(data.root_path, power_id, config),
    agent_deletion_owners: [
      ...collect_power_agent_owners(city),
      create_agent_lifecycle_owner(data.root_path, data.agents, city),
      { id: "registry", inspect: async (agent_id) => [
        ...new GroupRepository(data.database).list().filter(group => group.member_agent_ids.includes(agent_id)).map(group => ({ owner: "group", status: "blocked" as const, kind: "group", details: { group_id: group.group_id } })),
        ...data.city_tokens.list().filter(token => token.agent_ids.includes(agent_id)).map(token => ({ owner: "city_token", status: "blocked" as const, kind: "city_token", details: { token_id: token.token_id } })),
      ] },
      ...create_builtin_agent_reference_owners(data.root_path).map(owner => ({ ...owner,
        inspect: async (agent_id: string) => city.powers.get(owner.id)?.agent_resources ? [] : await owner.inspect(agent_id),
      })),
      create_shell_agent_owner(data.root_path, city),
    ],
    agent_references: async (agent_id) => [
      ...new GroupRepository(data.database).list().filter((group) => group.member_agent_ids.includes(agent_id)).map((group) => ({ kind: "group", group_id: group.group_id })),
      ...data.city_tokens.list().filter((token) => token.agent_ids.includes(agent_id)).map((token) => ({ kind: "city_token", token_id: token.token_id })),
      ...await read_power_agent_references(data.root_path, agent_id),
    ],
    host: {
      city,
      create_agent: async (config) => await create_cli_agent({ config, power_sources: data.power_sources, root_path: data.root_path, town: city.town, city }),
      resolve_model: async (model_id, config) => config ? create_cli_agent_model(config, city.town) : model_id ? await resolve_cli_agent_model(model_id, city.town) : undefined,
      resolve_workspace: async (config) => {
        coordinator.assert_available(undefined, config.workspace_id);
        const existing = city.workspaces.get(config.workspace_id);
        if (existing) return existing;
        const workspace = await create_cli_workspace(config, data.root_path);
        city.workspaces.add(workspace);
        return workspace;
      },
      resolve_chat_workspace: (agent_id) => agent_main_workspaces.require(agent_id),
      assert_workspace_idle: async (workspace_id) => {
        const shell = city.workspaces.get(workspace_id)?.shell;
        if (shell && (!shell.has_active_sessions || shell.has_active_sessions())) throw new ResourceError("resource_busy", "Workspace has active Shell processes or does not expose process status", 4);
      },
      release_agent: async (agent_id) => { await city.workspaces.remove(get_agent_main_workspace_id(agent_id)); },
      refresh_env: async (workspace_id) => {
        for (const workspace of city.workspaces.list()) if (!workspace_id || workspace.id === workspace_id) workspace.set_env(reload_cli_workspace_env(workspace.path, data.root_path));
      },
      invalidate: () => {},
    },
  });
}
