/** 仅供 Client 源码构建的共享入口。禁止引入 City 宿主、进程启动器或运行时实例。 */
export { CityAccess } from './city/CityAccess.js';
export { LocalHostClient } from './local/resources/LocalHostClient.js';
export type { CityChange } from './local/resources/types/ResourceChange.js';
export { local_endpoint } from './local/process/Endpoint.js';
export { RemoteCity } from './remote/RemoteCity.js';
export type { CityTarget } from './city/ResourceAccess.js';
export { city_sessions } from './city/CitySessions.js';
export { directory_client, project, records } from './city/rpc/Registry.js';
export { rpc_operation, type Call } from './city/rpc/Kernel.js';
export { actor_sessions } from './city/ActorSessions.js';
export { session_reference, actor_reference, type SessionIdentity } from './city/SessionReference.js';
export { bind_directory } from './city/DirectoryAccess.js';
export { session_contract } from './city/transport/SessionContract.js';
export { get_agent_main_workspace_id } from './workspace/WorkspaceIdentity.js';
export { archive_proxy } from './local/resources/ArchiveMethods.js';
export { session_control } from './city/transport/SessionControl.js';
export { session_edits } from './city/transport/SessionMethods.js';
export { validate_resource_input } from './local/resources/ResourceInput.js';
import type { SessionOperation } from './local/resources/SessionOperations.js';
import type { SessionResources } from './local/resources/SessionResources.js';
/** 只发布已登记的管理调用结果，不向连接暴露宿主资源类。 */
export type SessionResults = {
  /** 操作名和返回值由宿主登记的实现共同约束。 */
  [K in SessionOperation]: ReturnType<SessionResources[K]>;
};
export type { CitySession } from './city/types/CitySession.js';
