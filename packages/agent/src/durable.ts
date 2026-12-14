/** SQLite Durable Object 的 Agent Session 入口，宿主提供同一对象内的文件域。 */
import type { StorageScope } from "@downcity/type/workspace";
import type { DurableStorage } from "./types/store/DurableStorage.js";
import type { SessionStore } from "./types/store/SessionStore.js";
import { DurableSessionDatabase } from "./session/storage/agent-db/DurableSessionDatabase.js";
import { AgentSessionStore } from "./session/storage/agent-db/AgentSessionStore.js";
export type { DurableStorage } from "./types/store/DurableStorage.js";

/** 一个对象只属于一个 Agent；每个 City 实例独立释放自己的集合视图。 */
export function durable_sessions(storage: DurableStorage, agent_id: string, scope: StorageScope): SessionStore {
  const owner = new DurableSessionDatabase(storage, agent_id);
  return new AgentSessionStore({ agent_id, files: scope.files, storage_root_path: scope.root_path,
    database_location: scope.database_location, acquire_lease: read_only => owner.acquire(read_only) });
}
