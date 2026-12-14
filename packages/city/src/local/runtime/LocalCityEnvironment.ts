/**
 * 本机 City 装配。只有显式使用本机环境时才授予本机 Agent 技能目录挂载。
 * 环境仅返回构造参数，不持有运行时或发起后台任务。
 */
import path from "node:path";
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
      granted_mounts: [{
        host_path: path.join(storage.root_path, "agents"),
        access: "rw",
        reason: "Agent skill directories are written by the agent itself",
      }],
    }),
  };
}
