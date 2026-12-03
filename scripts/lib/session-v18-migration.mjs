/** v17→v18 离线批次：共用租约、备份、验证与恢复，不加载执行器。 */
import { create_version_migration } from "./session-version-migration.mjs";
import { content_digest, inspect_database, convert_database } from "./session-turn-finished-conversion.mjs";
export const { preflight, plan_batch, migrate, read_manifest, verify_batch, restore_batch } = create_version_migration({
  source_schema: 17, target_schema: 18, migration_policy: "session-turn-finished-v18",
  content_digest, inspect_database, convert_database,
});
