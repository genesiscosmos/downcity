/**
 * CLI 本地存储与 Repository 组合入口。
 *
 * Agent、Group 与 Workspace 登记共享 SQLite；Agent 私有文件与 Power 各由其仓储管理。
 */

import {
  assert_current_data_layout,
  get_local_database_path,
  LocalDatabase,
  LocalPowerPlatform,
  resolve_local_root_path,
} from "@downcity/city/local";
import {
  AgentRepository,
  GroupRepository,
  ensure_local_schema,
  PowerRepository,
  LocalSettingRepository,
  WorkspaceRepository,
  TownConnectionRepository,
} from "@downcity/city/local";
import { CityTokenRepository } from "@downcity/city/local";

/** CLI 进程使用的一组本地数据依赖。 */
export interface CliLocalData {
  /** 当前 root 唯一扩展目录和管理服务；不自行持有租约。 */
  power_sources: LocalPowerPlatform;
  /** 用户级数据根目录。 */
  root_path: string;
  /** 无业务语义的 SQLite Adapter。 */
  database: LocalDatabase;
  /** Agent 配置仓储。 */
  agents: AgentRepository;
  /** 共享 City 群组登记。 */
  groups: GroupRepository;
  /** Workspace 配置仓储。 */
  workspaces: WorkspaceRepository;
  /** Power 配置仓储。 */
  powers: PowerRepository;
  /** 平台明文设置仓储。 */
  settings: LocalSettingRepository;
  /** City HTTP 凭据及 Agent 授权范围。 */
  city_tokens: CityTokenRepository;
  /** City/Town 共用的持久服务连接事实源。 */
  town_connections: TownConnectionRepository;
}

/** 显式创建 CLI 本地数据依赖。 */
export function create_cli_local_data(root_path_input?: string): CliLocalData {
  const root_path = resolve_local_root_path(root_path_input);
  assert_current_data_layout(root_path);
  const database = new LocalDatabase({ filename: get_local_database_path(root_path) });
  ensure_local_schema(database);
  const settings = new LocalSettingRepository(database);
  const workspaces = new WorkspaceRepository(database);
  const agents = new AgentRepository(root_path, database);
  const groups = new GroupRepository(database);
  const powers = new PowerRepository(root_path);
  const city_tokens = new CityTokenRepository(database);
  const town_connections = new TownConnectionRepository(database);
  const power_sources = new LocalPowerPlatform(root_path, agents);
  return { root_path, database, agents, groups, workspaces, powers, settings, city_tokens, town_connections, power_sources };
}

/** 在短连接本地数据依赖上执行同步操作。 */
export function with_cli_local_data<TResult>(
  handler: (data: CliLocalData) => TResult,
): TResult {
  const data = create_cli_local_data();
  try {
    return handler(data);
  } finally {
    data.database.close();
  }
}
