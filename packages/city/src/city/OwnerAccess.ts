/** 仅由创建 City 的宿主绑定进程内资源。构造阶段不读取尚未启动的内核。 */
import { ResourceError } from '../local/resources/ResourceError.js';
import type { CityTarget } from './ResourceAccess.js';
import type { CityCore } from './runtime/CityCore.js';
import { direct_directory, direct_records, project } from './rpc/Registry.js';
import { Project, project_file_limit } from './rpc/Resources.js';
import { bind_directory } from './DirectoryAccess.js';
import { actor_sessions } from './ActorSessions.js';
import { actor_reference } from './SessionReference.js';
import { city_sessions } from './CitySessions.js';

export function owner_access(host: () => CityCore, signal: AbortSignal, check: () => void): CityTarget {
  const directory = direct_directory({
    groups: async () => host().groups.list(),
    services: async () => (await host().downtown.services.list()).items,
    agents: async () => host().agents.list(),
    agent: async id => host().agents.get(id),
    workspaces: async () => host().workspaces.list(),
    create_agent: async input => host().register_agent(input),
  });
  return {
    check, ...bind_directory(directory, 'owner'),
    downtown: () => host().downtown,
    async resolve(binding) {
      check();
      if (binding.direct) return binding.direct(host());
      throw new ResourceError('capability_missing', 'Operation unavailable on this City', 5);
    },
    records: scope => direct_records(scope, id => {
      check();
      return host().sdk_records(id);
    }),
    sessions: id => {
      const resolve = () => {
        check();
        const agent = host().agents.get(id);
        if (!agent) throw new ResourceError('resource_not_found', 'Agent is unavailable', 3);
        return agent;
      };
      const reference = actor_reference(id, signal);
      return city_sessions(signal, {
        ...actor_sessions(signal, resolve, reference, async (session_id, type, _, paging) =>
          (await resolve().sessions.read(session_id, type)).messages(paging)),
        restore: (session_id, archived_at, type) => resolve().sessions.restore(session_id, { archived_at, type }),
        async create(type, kind, workspace_id) {
          const agent = resolve();
          const workspace = workspace_id === undefined ? undefined : host().workspaces.get(workspace_id);
          if (workspace_id !== undefined && !workspace) throw new ResourceError('workspace_missing', 'Workspace not found', 4);
          const session = await agent.sessions.create({ type, kind, workspace: workspace ?? undefined });
          return reference(session);
        },
      });
    },
    project: id => project.direct(id, async address => {
      check();
      return new Project(address, {
        read_action: (agent, workspace, block, action, payload) =>
          host().read_project_action(agent, workspace, block, action, payload, check),
        read_file: async (workspace, name) => {
          const files = host().workspaces.get(workspace)?.files;
          if (!files?.read_file_bounded) throw new ResourceError('capability_missing', 'Bounded file reads unavailable', 5);
          return Buffer.from(await files.read_file_bounded(name, project_file_limit)).toString('base64');
        },
      });
    }),
  };
}
