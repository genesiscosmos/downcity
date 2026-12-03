/** 数据归属门禁。仅检查已知入口，不读取业务正文，不执行迁移或创建空替代数据。 */
import fs from "node:fs";
import path from "node:path";
import { ResourceError } from "../resources/ResourceError.js";

/** 宿主、离线管理与 Memory 装配共用的当前布局检查。 */
export function assert_current_data_layout(root_path: string): void {
  if (!path.isAbsolute(root_path)) return;
  const entries = ["data-layout-migration.pending", "user/user.json", "user/memory", "memory/dreaming", "city/interaction-management"];
  for (const entry of entries) {
    try { fs.lstatSync(path.join(root_path, entry)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    throw new ResourceError("data_layout_migration_required", "Complete explicit offline data layout migration before opening this data root", 5);
  }
}
