/**
 * 本地存储与 Repository 组合入口。
 *
 * Agent、Group 与 Workspace 登记共享 SQLite；Agent 私有文件与 Block 各由其仓储管理。
 */

import { DESKTOP_RENDERER_PROTOCOLS } from '../../block/RendererBindings.js';
import { existsSync as exists_sync } from 'node:fs';
import path from 'node:path';
import { prepare_session_storage } from '../resources/SessionStorageReadiness.js';
import { RootLease, resolve_resource_root } from '../resources/RootLease.js';
import { UserRepository } from '../repositories/UserRepository.js';
import { assert_current_data_layout } from './LocalDataLayout.js';
import { get_local_database_path, resolve_local_root_path } from './LocalPaths.js';
import { LocalDatabase } from '../database/LocalDatabase.js';
import { LocalBlockPlatform } from '../blocks/LocalBlockPlatform.js';
import { CityTokenRepository } from '../repositories/CityTokenRepository.js';
import { TownImageJobRepository } from '../repositories/TownImageJobRepository.js';
import { TownConnectionRepository } from '../repositories/TownConnectionRepository.js';
import { AgentRepository, GroupRepository, ensure_local_schema, BlockRepository, LocalSettingRepository, WorkspaceRepository } from '../product.js';

import type { LocalCityData } from '../types/LocalHost.js';

/** 显式创建本地数据依赖。 */
export function create_local_data(root_path_input?: string): LocalCityData {
  return assemble_data(resolve_local_root_path(root_path_input), []);
}

/** 运行时先校验整个 Session 存储，再恢复未完成的登记。失败时不发布宿主。 */
export async function open_runtime_data(root: string) {
  const data = acquire_data(root, DESKTOP_RENDERER_PROTOCOLS);
  try {
    await data.prepare_sessions();
    data.recover();
    return data;
  } catch (error) {
    data.close();
    throw error;
  }
}

/** 嵌入式宿主同步恢复首屏所需资料，异步 Session 准备由启动门禁触发。 */
export function open_local_host_data(root: string, renderer_protocols: readonly string[] = []) {
  const data = acquire_data(root, renderer_protocols);
  try {
    data.recover();
    const { database, recover, ...resources } = data;
    return { ...resources, image_jobs: new TownImageJobRepository(database) };
  } catch (error) {
    data.close();
    throw error;
  }
}

/** 数据库连接与根租约同生共死；通用短连接不执行宿主恢复。 */
function acquire_data(root: string, renderer_protocols: readonly string[]) {
  const root_path = resolve_resource_root(root);
  const lease = RootLease.acquire_write(root_path);
  try {
    if (exists_sync(path.join(root_path, 'works-conversion.pending'))) {
      throw new Error('work_storage_conversion_incomplete: finish explicit offline conversion');
    }
    const data = assemble_data(root_path, renderer_protocols);
    let closed = false;
    return {
      ...data,
      recover() {
        data.users.get();
        data.agents.recover_pending_commits();
        data.town_connections.migrate();
      },
      async prepare_sessions() {
        if (closed) throw Error('Local host storage closed');
        await prepare_session_storage(root_path, data.agents.registered_ids());
      },
      close() {
        if (closed) return;
        data.database.close();
        lease.release();
        closed = true;
      },
    };
  } catch (error) {
    lease.release();
    throw error;
  }
}

/** 短连接与持有写租约的宿主共用仓储装配，只有宿主负责运行时恢复。 */
function assemble_data(root_path: string, renderer_protocols: readonly string[]) {
  assert_current_data_layout(root_path);
  const database = new LocalDatabase({ filename: get_local_database_path(root_path) });
  try {
    ensure_local_schema(database);
    const users = new UserRepository(database);
    const settings = new LocalSettingRepository(database);
    const workspaces = new WorkspaceRepository(database);
    const agents = new AgentRepository(root_path, database);
    const groups = new GroupRepository(database);
    const blocks = new BlockRepository(root_path);
    const city_tokens = new CityTokenRepository(database);
    const town_connections = new TownConnectionRepository(database);
    const block_sources = new LocalBlockPlatform(root_path, agents, renderer_protocols);
    return { root_path, database, users, agents, groups, workspaces, blocks, settings, city_tokens, town_connections, block_sources };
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
