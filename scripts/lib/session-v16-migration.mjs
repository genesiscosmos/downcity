/** v15→v16 离线批次；复用停写租约、完整备份、暂存验收与恢复流程。 */
import { create_version_migration } from "./session-version-migration.mjs";
import { content_digest, inspect_database, convert_database } from "./session-agent-approval-conversion.mjs";

export const { preflight, plan_batch, migrate, read_manifest, verify_batch, restore_batch } = create_version_migration({
  source_schema: 15, target_schema: 16, migration_policy: "agent-approval-v16",
  content_digest, inspect_database, convert_database,
});
