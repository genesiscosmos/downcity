/** v16→v17 offline batch; shared leases, backup, verification and restore. */
import { create_version_migration } from "./session-version-migration.mjs";
import { content_digest, inspect_database, convert_database } from "./session-source-estimate-conversion.mjs";
export const { preflight, plan_batch, migrate, read_manifest, verify_batch, restore_batch } = create_version_migration({
  source_schema: 16, target_schema: 17, migration_policy: "session-source-estimate-v17",
  content_digest, inspect_database, convert_database,
});
