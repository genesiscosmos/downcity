/** Messenger 自己提供持久化 Agent 绑定/路由引用；不装配连接器、不迁移或创建数据库。 */
import fs from "node:fs/promises";
import path from "node:path";
import { read_interaction_management } from "./MessengerInteractionManagementStore.js";
import { LocalDatabase } from "@downcity/city/sqlite";
import { get_messenger_store_path } from "./MessengerStore.js";
import { read_messenger_accounts_config } from "../accounts/MessengerAccountConfig.js";
import type { BlockJsonObject } from "@downcity/city/block";

/** 只读取账号和可靠路由标识，不读取消息正文与凭据字段。 */
export async function read_messenger_agent_references(storage_path: string, config: BlockJsonObject, agent_id: string, immutable = false): Promise<Record<string, unknown>[]> {
  const references: Record<string, unknown>[] = [];
  for (const grant of (await read_interaction_management(storage_path)).grants) {
    if (grant.agent_ids.includes(agent_id)) references.push({ kind: "messenger_interaction_grant", grant_id: grant.grant_id });
  }
  for (const account of read_messenger_accounts_config(config).accounts) {
    if (account.agent_id === agent_id) references.push({ kind: "messenger_account", account_id: account.account_id });
    else if (!account.agent_id) references.push({ kind: "messenger_dynamic_target", account_id: account.account_id });
  }
  const database_path = get_messenger_store_path(storage_path);
  try { await fs.stat(database_path); }
  catch (error) { if (is_missing(error)) return references; throw error; }
  const database = new LocalDatabase({ filename: database_path, read_only: true, immutable });
  try {
    for (const row of database.prepare("SELECT conversation_id FROM messenger_conversations WHERE agent_id = ?").all(agent_id)) references.push({ kind: "messenger_conversation", conversation_id: row.conversation_id });
    const routes_table = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'messenger_completion_routes'").get();
    if (routes_table && database.prepare("SELECT 1 FROM messenger_completion_routes WHERE agent_id = ? LIMIT 1").get(agent_id)) references.push({ kind: "messenger_completion_route", agent_id });
  } finally { database.close(); }
  return references;
}

/** 默认布局只属于 Messenger owner，宿主装配不解释具体表。 */
export function messenger_storage_path(root_path: string): string { return path.join(root_path, "blocks", "messenger", "data", "shared"); }
function is_missing(error: unknown): boolean { return error instanceof Error && "code" in error && error.code === "ENOENT"; }

/** 配置提交只认账号绑定字段；凭据、消息和任意业务 JSON 都不参与引用提取。 */
export function messenger_configuration_agent_ids(config: Record<string, unknown>): string[] {
  return [...new Set(read_messenger_accounts_config(config as BlockJsonObject).accounts.flatMap(account => account.agent_id ? [account.agent_id] : []))];
}
