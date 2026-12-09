/** 数据归属门禁。仅检查已知入口，不读取业务正文，不执行迁移或创建空替代数据。 */
import fs from "node:fs";
import path from "node:path";
import { ResourceError } from "../resources/ResourceError.js";

/** 宿主、离线管理与 Memory 装配共用的当前布局检查。 */
export function assert_current_data_layout(root_path: string): void {
  if (!path.isAbsolute(root_path)) return;
  const entries = ["extensions", "data-layout-migration.pending", "user/user.json", "user/memory", "memory/dreaming", "city/interaction-management"];
  const allowed = new Set(["data", "src", "dist", ".runtime", "config.toml", "power.json", "package.json", "README.md", "package-lock.json", "pnpm-lock.yaml"]);
  for (const power_id of ["task", "messenger", "memory", "web", "email", "skill", "mcp"]) {
    const directory = path.join(root_path, "powers", power_id);
    if (fs.existsSync(directory) && fs.readdirSync(directory).some((name) => !allowed.has(name))) throw new ResourceError("data_layout_migration_required", `Power ${power_id} data requires explicit offline migration into data/shared; no data was moved`, 5);
  }
  const agents_path = path.join(root_path, "agents");
  if (fs.existsSync(agents_path)) {
    for (const agent_id of fs.readdirSync(agents_path)) {
      if (fs.existsSync(path.join(agents_path, agent_id, "powers")) || fs.existsSync(path.join(agents_path, agent_id, "memory"))) throw new ResourceError("data_layout_migration_required", "Agent Power data requires explicit offline migration into powers/<id>/data; no data was moved", 5);
    }
  }
  for (const entry of entries) {
    try { fs.lstatSync(path.join(root_path, entry)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    throw new ResourceError("data_layout_migration_required", "Complete explicit offline data layout migration before opening this data root", 5);
  }
}
