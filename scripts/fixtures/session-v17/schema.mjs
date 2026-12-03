/** 冻结 v17 schema，仅供显式离线转换。 */
import fs from "node:fs";
export const AGENT_SESSION_SCHEMA_VERSION = 17;
export const AGENT_SESSION_SCHEMA_SQL = fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
/** 历史拥有者与版本校验，不创建或修改数据库。 */
export function assert_agent_session_schema(database, agent_id) {
  if (Number(database.prepare("PRAGMA user_version").get().user_version) !== 17) throw new Error("v17_tool_database_version_mismatch");
  const row = database.prepare("SELECT agent_id,format_version FROM storage_metadata WHERE singleton_id=1").get();
  if (row?.agent_id !== agent_id || row.format_version !== 17) throw new Error("session_storage_identity_conflict");
}
