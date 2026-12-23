/**
 * 本机 City 装配。技能由 Block 按需读取，不向工作区授予 agents 目录权限。
 * 环境仅返回构造参数，不持有运行时或发起后台任务。
 */
import { LocalStorageProvider } from "../../workspace/storage/LocalStorageProvider.js";
import type { CityEnvironment } from "../../city/types/CityEnvironment.js";
import { resolve_local_root_path } from "./LocalPaths.js";

/** 使用明确目录、DC_PLATFORM_ROOT 或本机默认目录装配同一 City SDK。 */
export function local(root_path?: string): CityEnvironment {
  const storage = new LocalStorageProvider(resolve_local_root_path(root_path));
  return {
    storage,
    workspace_binding: workspace_id => ({
      runtime_path: storage.open_scope(["workspaces", workspace_id]).root_path,
      granted_mounts: [],
    }),
  };
}
