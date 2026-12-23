/**
 * City 本地产品数据组件内部聚合入口。
 *
 * 该入口提供 Downcity CLI 与 Desktop 使用的 Schema、Repository、环境装配和 Block
 * Loader。基础数据库 Adapter 仍不理解这些产品概念。
 */

export { ensure_local_schema, ensure_local_settings_schema } from "./database/LocalSchema.js";
export {
  resolve_local_agent_env,
  resolve_local_global_env,
} from "./runtime/LocalEnvironment.js";
export {
  AgentRepository,
  normalize_agent_id,
  create_agent_id,
  normalize_block_id,
} from "./repositories/AgentRepository.js";
export { WorkspaceRepository, normalize_workspace_id } from "./repositories/WorkspaceRepository.js";
export { WorkspaceSshAuthorization, resolve_workspace_ssh_access } from "./runtime/WorkspaceSshAuthorization.js";
export type {
  LocalWorkspaceSshAuthorization,
  LocalWorkspaceSshInput,
  LocalWorkspaceSshStatus,
} from "./types/WorkspaceSsh.js";
export { BlockRepository } from "./repositories/BlockRepository.js";
export { LocalSettingRepository } from "./repositories/LocalSettingRepository.js";
export { GroupRepository, normalize_group_id } from "./repositories/GroupRepository.js";
export type {
  LocalAgentConfig,
  LocalGroupConfig,
  LocalWorkspaceConfig,
} from "./types/LocalConfig.js";
export type {
  LocalBlockConfig,
  LocalBlockLoadFailure,
  LocalBlockLoadResult,
  LocalBlockRegistration,
} from "./types/LocalBlock.js";
