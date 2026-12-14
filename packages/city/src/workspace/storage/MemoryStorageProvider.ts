/** City 默认使用独立内存根；文件语义、分段读取和同键串行锁与独立 Agent 共用。 */
import { AgentMemoryStorageProvider } from "@downcity/agent/memory-storage";

/** 每个 City 拥有自己的 Provider，不共享同名逻辑路径的数据。 */
export class MemoryStorageProvider extends AgentMemoryStorageProvider {
  constructor(root_path = "/memory") { super(root_path); }
}
