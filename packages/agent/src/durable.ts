/** SQLite Durable Object 的 Agent Session 入口，宿主提供同一对象内的文件域。 */
import type { StorageProvider } from "@downcity/type/workspace";
import type { DurableStorage } from "./types/store/DurableStorage.js";
import type { SessionStore } from "./types/store/SessionStore.js";
import { durable_files } from "./session/storage/agent-db/DurableFiles.js";
import { DurableSessionDatabase } from "./session/storage/agent-db/DurableSessionDatabase.js";
import { AgentSessionStore } from "./session/storage/agent-db/AgentSessionStore.js";
export type { DurableStorage } from "./types/store/DurableStorage.js";

/** 一次绑定同时提供会话和工作记录，防止宿主只恢复消息却丢失完成事实。 */
export function durable_agent(database: DurableStorage, agent_id: string): {
  /** 该对象中 Agent 和 Power 使用的文件作用域。 */
  storage: StorageProvider;
  /** 只接受与已绑定 Agent 一致的访问。 */
  sessions: (id: string) => SessionStore;
} {
  if (!agent_id || agent_id !== agent_id.trim() || /[\\/\0]/.test(agent_id) || agent_id === "." || agent_id === "..") throw new TypeError("Invalid Agent ID");
  const owner = new DurableSessionDatabase(database, agent_id);
  const storage = durable_files(database);
  return { storage, sessions(id) {
    if (id !== agent_id) throw new Error("session_storage_identity_conflict");
    const scope = storage.open_scope(["agents", id]);
    return new AgentSessionStore({ agent_id, files: scope.files, storage_root_path: scope.root_path,
      database_location: scope.database_location, acquire_lease: read_only => owner.acquire(read_only) });
  } };
}
