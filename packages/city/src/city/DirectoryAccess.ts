/** 构造时确定目录能力。管理身份只来自本机握手，远端权限每次向服务查询。 */
import { agent_main_workspace_owner } from '../workspace/WorkspaceIdentity.js';
import { city_token_permissions } from '../local/types/CityToken.js';
import { describe_agent } from './CityDirectory.js';
import { capability_snapshot, local_directory_methods } from './rpc/Resources.js';
import type { directory_client } from './rpc/Registry.js';
import type { LocalHostClient } from '../local/resources/LocalHostClient.js';
import { agent_writes } from '../local/resources/DirectoryQueries.js';
import type { CityAgent, CityAgentInput } from './types/CitySession.js';
import type { RemoteCityAgentInfo } from '../types/remote/RemoteCity.js';
import { ResourceError, require_agent_id } from '../local/resources/ResourceError.js';

type Directory = ReturnType<typeof directory_client>;
type Created = {
  /** 目录中的公开身份，供构造 Agent 引用。 */
  info: RemoteCityAgentInfo;
  /** 仅本机登记会返回的摘要。 */
  summary?: CityAgent['summary'];
};

export function bind_directory(directory: Directory, target: 'owner' | 'remote' | LocalHostClient) {
  const local = typeof target === 'string' ? undefined : target;
  function management() {
    if (!local) throw new ResourceError('capability_missing', 'Local City management requires a local connection', 5);
    return local;
  }
  const writes = agent_writes.proxy((method, fields) => management().call(method, fields,
    method === 'agent.avatar' ? undefined : { timeout_ms: 130000 }));
  return {
    directory, management, writes,
    capabilities: target === 'remote'
      ? async () => capability_snapshot(false, await directory.capabilities())
      : async (workspaces: () => Promise<readonly { /** 所属工作区标识。 */ id: string }[]>) => capability_snapshot(!!local, {
          session_methods: [...local?.session_methods ?? []],
          available_methods: local_directory_methods(local?.available_methods),
          permissions: [...city_token_permissions],
          workspaces: (await workspaces()).map(item => item.id).filter(id => agent_main_workspace_owner(id) === undefined),
          records: [],
        }),
    create_agent: local
      ? async (input: CityAgentInput): Promise<Created> => {
          const { agent, summary } = await writes.create({ ...input });
          return { info: describe_agent({ ...agent, id: agent.agent_id }), summary };
        }
      : async ({ id, name, description = '', ...settings }: CityAgentInput): Promise<Created> => {
          require_agent_id(id);
          if (Object.keys(settings).length) throw new ResourceError('capability_missing', 'Agent settings require a local connection', 5);
          return { info: await directory.create_agent(id, name, description) };
        },
  };
}
