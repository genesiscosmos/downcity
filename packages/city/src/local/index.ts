/**
 * @downcity/city/local — City 本地持久化与产品配置入口。
 *
 * 该入口只暴露无业务语义的数据库和路径能力。Agent、Workspace、Block 等
 * 数据库、路径、配置 Repository、环境装配与 Block Loader 由同一入口提供。
 */

export { local } from "./runtime/LocalCityEnvironment.js";
export { TownConnectionRepository, TownConnectionConflictError } from "./repositories/TownConnectionRepository.js";
export { TownImageJobRepository } from "./repositories/TownImageJobRepository.js";
export { normalize_town_url } from "./runtime/TownConnectionMigration.js";
export type { TownConnection, TownAccount, TownAccountInput, TownCredentials, TownConnectionInput, TownConnectionListOptions } from "./types/TownConnection.js";
export { UserSessionRepository, UserSessionExpiredError } from "./repositories/UserSessionRepository.js";
export type { StoredUserSession } from "./types/UserSession.js";
export { assert_current_data_layout, assert_shared_data_layout } from "./runtime/LocalDataLayout.js";
export { UserRepository, LOCAL_USER_ID } from "./repositories/UserRepository.js";
export type { LocalUser } from "./repositories/UserRepository.js";

export { CityTokenRepository } from "./repositories/CityTokenRepository.js";
export { city_token_permissions } from "./types/CityToken.js";
export type { CityTokenGrants, CityTokenPermission, CityTokenScope, CityTokenSummary, CityTokenConfig, IssuedCityToken } from "./types/CityToken.js";

export { LocalDatabase } from "./database/LocalDatabase.js";
export { AgentMainWorkspaces, agent_main_workspace_owner, get_agent_main_workspace_id, get_agent_main_workspace_path } from "./runtime/AgentMainWorkspace.js";
export { resolve_local_city_id } from "./runtime/LocalCityIdentity.js";
export type {
  LocalDatabaseMutationResult,
  LocalDatabaseOptions,
  LocalDatabaseQueryResult,
  LocalDatabaseStatement,
  LocalDatabaseTransaction,
  LocalDatabaseValue,
  LocalPreparedMutationResult,
  LocalPreparedStatement,
} from "./types/Database.js";
export {
  get_local_database_path,
  get_local_agent_path,
  get_local_agents_path,
  get_local_env_path,
  get_local_block_path,
  get_local_blocks_path,
  resolve_local_root_path,
} from "./runtime/LocalPaths.js";

export * from "./product.js";
export { BlockSourceRepository } from "./repositories/BlockSourceRepository.js";
export { BlockSourceManager } from "./blocks/BlockSourceManager.js";
export { LocalBlockPlatform } from "./blocks/LocalBlockPlatform.js";
export { BlockSourceService } from "./blocks/BlockSourceService.js";
export { BlockSourceHost } from "./blocks/BlockSourceHost.js";
export { BlockSourceModelRegistry } from "./blocks/BlockSourceModelRegistry.js";
export { block_source_browser_runtime_source } from "./blocks/BlockSourceBrowserRuntime.js";
export type { SourceBlockView, BlockSourceRendererArtifact } from "./types/BlockSourceRenderer.js";
export { BlockSourceFailure } from "./blocks/BlockSourceError.js";
export { resolve_block_source_host_modules } from "./blocks/BlockSourceModules.js";
export { normalize_block_source } from "./blocks/BlockOrigin.js";
export type { BlockOrigin, BlockSourceResult, BlockSourceConfigurationView, BlockSourceRecord, BlockSourceSnapshot, BlockSourceRuntime, BlockSourceManagerOptions } from "./types/BlockSource.js";
export type { BlockSourceCatalog, BlockSourceHostOptions } from "./types/BlockSourceHost.js";
export { RootLease, resolve_resource_root, get_root_identity, resource_root_exists } from "./resources/RootLease.js";
export { prepare_session_storage, assert_session_storage_ready, SESSION_STORAGE_MARKER } from "./resources/SessionStorageReadiness.js";
export { ResourceError, as_resource_error } from "./resources/ResourceError.js";
export { ManagementChannel } from "./resources/ManagementChannel.js";
export { request_management } from "./resources/ManagementClient.js";
export { MANAGEMENT_VERSION } from "./resources/ManagementWire.js";
export type { ResourceDispatcher } from "./resources/ManagementChannel.js";
export { validate_resource_input } from "./resources/ResourceInput.js";
export { ChatInbox, type ChatSubmission } from './resources/ChatInbox.js';
export { ResourceService } from "./resources/ResourceService.js";
export { ResourceStore } from "./resources/ResourceStore.js";
export { resource_revision, ResourceCoordinator } from "./resources/ResourceCoordinator.js";
export { LocalHostClient, select_local_host } from "./resources/LocalHostClient.js";
export type { LocalHostClientOptions, LocalHostCallOptions, LocalHostTransport, LocalHostSelection } from "./types/LocalHostClient.js";
export type { ResourceDependencies, ResourceHost } from "./resources/types.js";

export { TownServiceDispatcher, TOWN_SERVICE_CAPABILITIES } from "./resources/TownServiceDispatcher.js";
export type { TownResponseOpen, TownResponseChunk } from "./resources/TownServiceDispatcher.js";

export type { ResourceChange, CityChange } from "./resources/types/ResourceChange.js";


export type { AgentDeletionInspection, AgentDeletionOperation, AgentDeletionResult, AgentDeletionOperationResult } from "./resources/types/AgentDeletion.js";

export { read_block_manifest, resolve_block_entry } from "./blocks/BlockManifest.js";
export type { BlockManifest } from "./blocks/BlockManifest.js";

export { local_agent_profiles } from './runtime/LocalResources.js';
export { create_local_agent, create_local_workspace, resolve_local_agent_model } from './runtime/AgentAssembly.js';
export { create_local_data, open_local_host_data, with_local_data } from './runtime/LocalData.js';
export { LocalTownHost } from './runtime/LocalTownHost.js';
export type { LocalHostOptions, LocalCityData } from './types/LocalHost.js';

export { agent_models } from './repositories/AgentModels.js';

export { session_tool_summary } from "./resources/SessionTools.js";

/** 两种本地宿主使用相同的恢复顺序、扩展调度和管理通道。 */
export { activate_local_host } from './runtime/HostStartup.js';
export { StartupGate, guard_local_resources } from './runtime/StartupGate.js';
export { initialize_local_blocks } from './runtime/BlockInitialization.js';
export { LocalBlockStartup } from './runtime/LocalBlockStartup.js';
export { create_startup_timer } from './runtime/StartupWork.js';
export { create_local_owner } from './runtime/LocalOwner.js';
export { session_interaction_id } from '../city/block/builtin/interaction/InteractionBlock.js';
export { builtin_catalog } from './resources/BuiltinBlocks.js';
export type { TownCreditCardSummary, TownCreditsSummary, TownUsageDay, TownAccountResources } from "./types/TownAccountResources.js";
export { TownLoginTransaction } from './runtime/TownLoginTransaction.js';
export { TownLogins } from './runtime/TownLogins.js';
export type { TownLoginCallback, TownLoginStartInput, TownLoginStatus, TownLoginStartResult, TownLoginResult } from './types/TownLogin.js';
export type * from './types/LocalDowntown.js';
export { LocalDowntowns } from './runtime/LocalDowntowns.js';

export type { CityRemoteConfig, CityRemoteState } from './types/CityRemote.js';
export type { SessionShell, SessionShellAddress, SessionShellOutput } from './types/SessionShell.js';

export { public_settings, type DesktopEvent } from './resources/DesktopEvents.js';
export { dispatch_offline_resource } from './resources/OfflineResources.js';

export { assert_session_identity } from "../city/CitySessions.js";

export { ensure_local_city, local_status, shutdown_local_city } from './process/LocalProcess.js';
export { local_endpoint } from './process/Endpoint.js';
