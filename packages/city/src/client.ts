/** 仅供 Client 源码构建的共享入口。禁止引入 City 宿主、进程启动器或运行时实例。 */
export { CityAccess } from './city/CityAccess.js';
export { LocalHostClient } from './local/resources/LocalHostClient.js';
export type { CityChange } from './local/resources/types/ResourceChange.js';
export { local_endpoint } from './local/process/Endpoint.js';
export { RemoteCity } from './remote/RemoteCity.js';
