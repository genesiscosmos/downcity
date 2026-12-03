/** Messenger 管理事实的统一解码；运行时授权和离线引用检查使用同一规则。 */
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { PowerInteractionManagementSnapshot } from "@downcity/city/power";

const recipient_schema = z.object({
  channel: z.literal("telegram"), issuer: z.string().min(1), subject_id: z.string().min(1),
  chat_id: z.string().min(1), chat_type: z.literal("private"), thread_id: z.undefined().optional(), principal_id: z.string().min(1),
});
const grant_schema = recipient_schema.extend({
  grant_id: z.string().min(1), agent_ids: z.array(z.string().min(1)).min(1), created_by: z.literal("host"), created_at: z.string().datetime(),
});
const snapshot_schema = z.object({ recipients: z.array(recipient_schema), grants: z.array(grant_schema) }).superRefine((snapshot, context) => {
  for (const entries of [snapshot.recipients, snapshot.grants]) {
    if (entries.some(entry => entry.chat_id !== entry.subject_id) || new Set(entries.map(entry => entry.principal_id)).size !== entries.length) {
      context.addIssue({ code: "custom", message: "Invalid verified private chat identity" });
    }
  }
  if (new Set(snapshot.grants.map(grant => grant.grant_id)).size !== snapshot.grants.length) context.addIssue({ code: "custom", message: "Duplicate management grant identity" });
});

/** 损坏时明确拒绝，不把缺失字段或未知身份解释为授权。 */
export function parse_interaction_management(content: string): PowerInteractionManagementSnapshot {
  return snapshot_schema.parse(JSON.parse(content));
}

/** 离线只读管理授权；无账本为空，权限和损坏失败传播给所有者报告。 */
export async function read_interaction_management(storage_path: string): Promise<PowerInteractionManagementSnapshot> {
  let content: string;
  try { content = await fs.readFile(path.join(storage_path, "interaction-management", "management.json"), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { recipients: [], grants: [] }; throw error; }
  return parse_interaction_management(content);
}
