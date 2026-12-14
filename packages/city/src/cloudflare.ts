/** Cloudflare SQLite Durable Object 的单 Agent 环境；调用方在对象内串行执行同一会话。 */
import { durable_agent, type DurableStorage } from "@downcity/agent/durable";
import type { CityEnvironment } from "./city/types/CityEnvironment.js";
export type { DurableStorage } from "@downcity/agent/durable";

/** 不保存平台存储句柄到模块全局；每个请求可重新装配 City。 */
export function cloudflare(database: DurableStorage, agent_id: string): CityEnvironment {
  const { storage, sessions } = durable_agent(database, agent_id);
  // 资料随同一物理对象持久化；跨对象共享账户资料时由宿主显式覆盖 user。
  const sql = database.sql;
  sql.exec(`CREATE TABLE IF NOT EXISTS city_profile (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), display_name TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`).toArray();
  const profile = (name?: string) => database.transactionSync(() => {
    const now = new Date().toISOString();
    sql.exec("INSERT OR IGNORE INTO city_profile VALUES (1, '', ?, ?)", now, now).toArray();
    if (name !== undefined) sql.exec("UPDATE city_profile SET display_name=?, updated_at=? WHERE singleton=1", name.trim(), now).toArray();
    const row = sql.exec("SELECT * FROM city_profile WHERE singleton=1").toArray()[0];
    if (!row || typeof row.display_name !== "string" || typeof row.created_at !== "string" || typeof row.updated_at !== "string") {
      throw new Error("Invalid City profile");
    }
    return { user_id: "local" as const, display_name: row.display_name, created_at: row.created_at, updated_at: row.updated_at };
  });
  return { storage, persistence: { sessions, user: {
    read: async () => profile(), update: async name => profile(name),
  } } };
}
