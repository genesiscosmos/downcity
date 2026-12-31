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
