/**
 * 本地存储与 Repository 组合入口。
 *
 * Agent、Group 与 Workspace 登记共享 SQLite；Agent 私有文件与 Power 各由其仓储管理。
 */

import { assert_current_data_layout } from './LocalDataLayout.js';
import { get_local_database_path, resolve_local_root_path } from './LocalPaths.js';
import { LocalDatabase } from '../database/LocalDatabase.js';
import { LocalPowerPlatform } from '../powers/LocalPowerPlatform.js';
import { CityTokenRepository } from '../repositories/CityTokenRepository.js';
import { TownConnectionRepository } from '../repositories/TownConnectionRepository.js';
import { AgentRepository, GroupRepository, ensure_local_schema, PowerRepository, LocalSettingRepository, WorkspaceRepository } from '../product.js';

import type { LocalCityData } from '../types/LocalHost.js';

/** 显式创建本地数据依赖。 */
export function create_local_data(root_path_input?: string): LocalCityData {
  const root_path = resolve_local_root_path(root_path_input);
  assert_current_data_layout(root_path);
  const database = new LocalDatabase({ filename: get_local_database_path(root_path) });
  try {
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
  } catch (error) { database.close(); throw error; }
}

/** 在短连接本地数据依赖上执行同步操作。 */
export function with_local_data<TResult>(
  handler: (data: LocalCityData) => TResult,
): TResult {
  const data = create_local_data();
  try {
    return handler(data);
  } finally {
    data.database.close();
  }
}
