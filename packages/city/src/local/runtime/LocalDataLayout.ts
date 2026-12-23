/** 数据归属门禁。仅检查已知入口，不读取业务正文，不执行迁移或创建空替代数据。 */
import { block_resource_layout } from "../repositories/BlockResourceLayout.js";
import fs from "node:fs";
import path from "node:path";
import { ResourceError } from "../resources/ResourceError.js";

/** 宿主、离线管理与 Memory 装配共用的当前布局检查。 */
export function assert_current_data_layout(root_path: string): void {
  if (fs.lstatSync(path.join(root_path, "block-conversion.pending"), { throwIfNoEntry: false })) {
    throw new ResourceError("data_layout_migration_required", "Incomplete Blocks copy; retry from the original root", 5);
  }
  assert_shared_data_layout(root_path, "blocks");
}

/** 离线工具要在改名之前验证共享目录；运行中的宿主只接受 blocks。 */
export function assert_shared_data_layout(root_path: string, collection: "powers" | "blocks"): void {
  if (!path.isAbsolute(root_path)) return;
  const legacy = collection === "powers";
  const manifest = legacy ? "power" : "block";
  const entries = [legacy ? "blocks" : "powers", "extensions", "data-layout-migration.pending", "user/user.json", "user/memory", "memory/dreaming", "city/interaction-management"];
  const allowed = new Set(["data", "src", "dist", ".runtime", "config.toml", `${manifest}.toml`, "index.ts", `${manifest}.json`, "package.json", "README.md", "package-lock.json", "pnpm-lock.yaml"]);
  // 目录由对应 Block 原位管理，不能把认证或服务器配置搬到业务数据层。
  for (const block_id of ["task", "messenger", "memory", "web", "email", "skill", ...block_resource_layout.keys()]) {
    const directory = path.join(root_path, collection, block_id);
    if (fs.existsSync(directory) && fs.readdirSync(directory).some((name) => !allowed.has(name) && !block_resource_layout.get(block_id)?.directories.includes(name))) throw new ResourceError("data_layout_migration_required", `Block ${block_id} data requires explicit offline migration into data/shared; no data was moved`, 5);
  }
  for (const entry of entries) {
    try { fs.lstatSync(path.join(root_path, entry)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (entry === "powers") throw new ResourceError("data_layout_migration_required", "Offline conversion required: run scripts/migrate-blocks.mjs before opening this data root", 5);
    throw new ResourceError("data_layout_migration_required", "Complete explicit offline data layout migration before opening this data root", 5);
  }
}
