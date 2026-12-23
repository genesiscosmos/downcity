/** 数据归属门禁。仅检查已知入口，不读取业务正文，不执行迁移或创建空替代数据。 */
import { power_resource_layout } from "../repositories/PowerResourceLayout.js";
import fs from "node:fs";
import path from "node:path";
import { ResourceError } from "../resources/ResourceError.js";

/** 宿主、离线管理与 Memory 装配共用的当前布局检查。 */
export function assert_current_data_layout(root_path: string): void {
  if (!path.isAbsolute(root_path)) return;
  const entries = ["extensions", "data-layout-migration.pending", "user/user.json", "user/memory", "memory/dreaming", "city/interaction-management"];
  const allowed = new Set(["data", "src", "dist", ".runtime", "config.toml", "power.toml", "index.ts", "power.json", "package.json", "README.md", "package-lock.json", "pnpm-lock.yaml"]);
  // 目录由对应 Power 原位管理，不能把认证或服务器配置搬到业务数据层。
  for (const power_id of ["task", "messenger", "memory", "web", "email", "skill", ...power_resource_layout.keys()]) {
    const directory = path.join(root_path, "powers", power_id);
    if (fs.existsSync(directory) && fs.readdirSync(directory).some((name) => !allowed.has(name) && !power_resource_layout.get(power_id)?.directories.includes(name))) throw new ResourceError("data_layout_migration_required", `Power ${power_id} data requires explicit offline migration into data/shared; no data was moved`, 5);
  }
  for (const entry of entries) {
    try { fs.lstatSync(path.join(root_path, entry)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    throw new ResourceError("data_layout_migration_required", "Complete explicit offline data layout migration before opening this data root", 5);
  }
}
