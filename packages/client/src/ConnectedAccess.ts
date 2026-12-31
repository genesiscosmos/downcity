/** Client 在握手时固定连接身份。所有公开资源共享同一 RPC 调用和关闭信号。 */
import { ResourceError } from '@downcity/type';
import {
  city_sessions, directory_client, project, records, rpc_operation,
  type Call, type CityTarget, type LocalHostClient, type RemoteCity,
} from '../../city/src/client.js';

/** 每个连接只能选择一种通道。管理方法失败后不能转到另一种身份执行。 */
export function connected_access(connection: { /** 已握手的本机管理连接。 */ local: LocalHostClient } |
  { /** 仅携带远程授权的公开连接。 */ remote: RemoteCity }, signal: AbortSignal, check: () => void): CityTarget {
  const local = 'local' in connection ? connection.local : undefined;
  const rpc: Call = async input => {
    check();
    return 'local' in connection ? connection.local.call(rpc_operation, input) : connection.remote.rpc(input);
  };
  const directory = directory_client(rpc);
  return {
    check, directory, local,
    remote_capabilities: local ? undefined : () => directory.capabilities(),
    async resolve(binding) {
      check();
      if (local && binding.managed) return binding.managed(local);
      if (binding.published) return binding.published(rpc);
      throw new ResourceError('capability_missing', 'Operation unavailable on this connection', 5);
    },
    records: scope => records.proxy(scope, rpc),
    project: id => project.proxy(id, rpc),
    sessions: id => city_sessions(id, () => {
      check();
      return 'local' in connection ? connection.local : connection.remote.agent_core(id);
    }, signal, { rpc }),
  };
}
