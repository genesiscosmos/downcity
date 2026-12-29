/**
 * @downcity/city — City 组合根、Block 生命周期与 HTTP/RPC transport。
 *
 * City 维护多 Agent 运行时引用并提供可选 HTTP/RPC transport。根入口额外导出
 * 应用装配常用的 Agent、Workspace、Shell 与 Storage 构造器；Block、Workspace
 * 和 Shell 的专业 API 由本 package 的稳定子路径提供。
 */

export type { CityEnvironment, CityPersistence, CityUserProfile } from "./city/types/CityEnvironment.js";
export { City, type OwnedCity, type LocalCity, type RemoteCityConnection } from "./city/City.js";
export type { CityAgent, CityAgentInput, CitySession, CitySessionInfo } from "./city/types/CitySession.js";
export type { CityOptions, CityCreateOptions, CityEndpointOptions, CityStatus } from "./city/types/CityOptions.js";
export type { CityCore as CityHost } from "./city/runtime/CityCore.js";
export type { CityCreateAgent, CityCreateAgentInput } from "./city/types/CityCreateAgent.js";
export { Agent, Group } from "@downcity/agent";
export { RemoteAgent } from "./remote/RemoteAgent.js";
export { RemoteCity, RemoteCityAgent } from "./remote/RemoteCity.js";
export type { RemoteCityOptions, RemoteCityAgentInfo } from "./types/remote/RemoteCity.js";
export type {
  AgentOptions,
  GroupOptions,
} from "@downcity/agent";
export type { CityRuntime } from "@downcity/type";
export { Town, TownServices } from "./town/Town.js";
export type { TownOptions, TownRegistration, TownConnection, TownSource, TownLoginInput, TownLoginResult, TownAuthAdapter } from "./town/types/Town.js";
export type { TownModelEntry, TownModelList, TownDirectModelRegistration } from "./town/types/TownModels.js";
export type { TownModelClient } from "./town/TownModels.js";
export type { TownImageJobOrigin, TownImageJobStore } from "./town/types/TownImageJobs.js";
export { TownError, create_downtown_id, normalize_downtown_url } from "./town/index.js";
export type { RemoteAgentOptions } from "./types/remote/RemoteAgentOptions.js";
export {
  LocalFileSystem,
  StorageRouter,
  LocalStorageProvider,
  MemoryStorageProvider,
  Workspace,
} from "@/workspace/index.js";
export { Shell } from "@/shell/index.js";
export type {
  LocalFileSystemOptions,
  StorageProvider,
  StorageRouterOptions,
  StorageRecords,
  StorageRecord,
  StorageChange,
  RecordDatabase,
  WorkspaceOptions,
} from "@/workspace/index.js";
export type { ShellOptions } from "@/shell/index.js";
export type {
  CityAgents,
  CityGroups,
  CityListenOptions,
  CityRuntimeOptions,
  CityProgramContext,
  CityWorkspaces,
} from "./city/types/City.js";
export type {
  CityBlockCollection,
  CityBlockHost,
  CityBlockInput,
  CityBlocks,
} from "./city/types/CityBlock.js";
export {
  create_city_host_instance_id,
  get_city_host_state_path,
  is_process_alive,
  read_city_host_state,
  register_city_host,
  request_city_host_shutdown,
  unregister_city_host,
  wait_for_city_host_exit,
} from "./city/host/CityHostRegistry.js";
export type { CityHostOwner, CityHostState } from "./city/host/CityHostRegistry.js";

/** IPC 与网络资源调用的稳定错误码。 */
export { ResourceError } from './local/resources/ResourceError.js';

/** Transport 实现由 City.http() / City.rpc() 持有，不作为独立构造器公开。 */
export type {
  AgentHttpBinding,
  AgentHttpListenOptions,
} from "./city/transport/types/AgentHttpBinding.js";
export type { CityHttpRuntimeOptions } from "./city/transport/types/CityHttpRuntime.js";
export type { CityAgentHttpExtension } from "./city/transport/types/CityHttpRuntime.js";
export type {
  AgentRpcBinding,
  AgentRpcListenOptions,
} from "./city/transport/types/AgentRpcBinding.js";
export type { AgentRpcRuntimeOptions } from "./city/transport/types/AgentRpcRuntime.js";
export type { CityRpcRuntimeOptions } from "./city/transport/types/CityRpcRuntime.js";

export type { AgentResourceOwner, AgentResourceFinding } from "./city/types/AgentResourceOwner.js";

export { clock } from "./clock/Clock.js";
export type { AgentHook, AgentHooks, AgentHookView, AgentHookRun, ClockSource, MessengerSource } from "@downcity/agent";

export type * from "./city/block/builtin/interaction/types/NotificationRenderer.js";
export type * from "./city/block/builtin/interaction/types/Notification.js";
