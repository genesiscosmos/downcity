/** Client 在握手时固定连接身份。所有公开资源共享同一 RPC 调用和关闭信号。 */
import { ResourceError } from '@downcity/type';
import {
  bind_directory, directory_client, project, records, rpc_operation,
  type Call, type CityTarget, type LocalHostClient, type RemoteCity,
} from '@downcity/city/client-sdk';
import { local_sessions, remote_sessions } from './ConnectedSessions.js';

/** 每个连接只能选择一种通道。管理方法失败后不能转到另一种身份执行。 */
export function connected_access(connection: { /** 已握手的本机管理连接。 */ local: LocalHostClient } |
  { /** 仅携带远程授权的公开连接。 */ remote: RemoteCity }, signal: AbortSignal): CityTarget {
  const check = () => signal.throwIfAborted();
  const local = 'local' in connection ? connection.local : undefined;
  const invoke: Call = 'local' in connection
    ? input => connection.local.call(rpc_operation, input)
    : input => connection.remote.rpc(input);
  const rpc: Call = async input => { check(); return invoke(input); };
  return {
    check, ...bind_directory(directory_client(rpc), local ?? 'remote'),
    async resolve(binding) {
      check();
      if (local && binding.managed) return binding.managed(local);
      if (binding.published) return binding.published(rpc);
      throw new ResourceError('capability_missing', 'Operation unavailable on this connection', 5);
    },
    records: scope => records.proxy(scope, rpc),
    project: id => project.proxy(id, rpc),
    sessions: 'local' in connection
      ? id => local_sessions(connection.local, id, signal, rpc)
      : id => remote_sessions(connection.remote, id, signal, rpc),
  };
}
