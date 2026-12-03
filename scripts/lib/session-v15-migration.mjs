/** v14→v15 离线批次；复用停写租约、完整备份、暂存验收与恢复流程。 */
import { create_version_migration } from "./session-version-migration.mjs";
import { content_digest, inspect_database, convert_database } from "./session-model-usage-conversion.mjs";

export const { preflight, plan_batch, migrate, read_manifest, verify_batch, restore_batch } = create_version_migration({
  source_schema: 14, target_schema: 15, migration_policy: "session-model-usage-v15",
  content_digest, inspect_database, convert_database,
});
