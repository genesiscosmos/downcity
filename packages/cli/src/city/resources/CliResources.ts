/** CLI 宿主资源服务装配，复用当前 City/Repository；不拥有宿主启动或停止权限。 */
import { ResourceService, ResourceCoordinator, ResourceError, GroupRepository, AgentMainWorkspaces, get_agent_main_workspace_id } from "@downcity/city/local";
import type { CliTownHost } from "../runtime/CliTownHost.js";
import { CLI_TOWN_CAPABILITIES } from "../runtime/CliTownHost.js";
import { read_power_agent_references, read_power_configuration_agent_ids } from "@downcity/powers";
import { Group } from "@downcity/agent";
import type { City } from "@downcity/city";
import type { CliLocalData } from "../runtime/LocalData.js";
import { create_cli_agent, create_cli_agent_model, create_cli_workspace, resolve_cli_agent_model, reload_cli_workspace_env } from "../runtime/AgentAssembly.js";

/** 将产品装配能力注入共用用例，门禁由宿主懒解析同时使用。 */
export function create_cli_resources(data: CliLocalData, city: City, coordinator: ResourceCoordinator, town_host: CliTownHost, agent_main_workspaces: AgentMainWorkspaces): ResourceService {
  return new ResourceService({ power_sources: data.power_sources, root_path: data.root_path, agents: data.agents,
    town: { capabilities: CLI_TOWN_CAPABILITIES, dispatch: (method, input) => town_host.dispatch(method, input) },
    workspaces: data.workspaces, groups: data.groups, coordinator, immutable: false,
    power_configuration_agent_ids: (power_id, config) => read_power_configuration_agent_ids(data.root_path, power_id, config),
    agent_references: async (agent_id) => [
      ...data.groups.list().filter((group) => group.member_agent_ids.includes(agent_id)).map((group) => ({ kind: "group", group_id: group.group_id })),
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
      sync_groups: () => sync_cli_groups(data.groups, city),
      release_agent: async (agent_id) => { await city.workspaces.remove(get_agent_main_workspace_id(agent_id)); },
      refresh_env: async (workspace_id) => {
        for (const workspace of city.workspaces.list()) if (!workspace_id || workspace.id === workspace_id) workspace.set_env(reload_cli_workspace_env(workspace.path, data.root_path));
      },
      invalidate: () => {},
    },
  });
}

/** 将 SQLite 成员登记投影到 CLI City；空组也保留运行时历史入口。 */
export async function sync_cli_groups(groups: GroupRepository, city: City): Promise<void> {
  for (const config of groups.list()) {
    const members = config.member_agent_ids.flatMap(id => { const agent = city.agents.get(id); return agent ? [agent] : []; });
    const existing = city.groups.get(config.group_id);
    if (existing && existing.members.length === members.length && existing.members.every((agent, index) => agent === members[index])) continue;
    if (existing) await city.groups.remove(config.group_id);
    const model = config.model;
    city.groups.add(new Group({ id: config.group_id, name: config.name, instruction: config.instruction, members,
      model: model ? { decision: (input, signal) => city.town.models.decision({ model, input: { ...input }, signal }) } : undefined,
    }));
  }
}
