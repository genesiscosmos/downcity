/**
 * Agent 单库集合存储的构造参数。
 * 文件能力属于 Agent 私有数据根；数据库连接、租约与 Session 视图由集合统一拥有。
 */
import type { AgentSessionDiagnosticSink } from "./AgentSessionDiagnostic.js";
import type { FileSystem, StorageDatabaseLocation } from "@downcity/type";

/** AgentSessionStore 构造参数。 */
export interface AgentSessionStoreOptions {
  /** 当前 Agent 内部数据文件能力。 */
  files: FileSystem;
  /** 当前 Agent 内部数据的绝对根路径。 */
  storage_root_path: string;
  /** 当前 Session 查询视图所属 Agent 的稳定标识。 */
  agent_id: string;
  /** Session 数据库使用本地文件还是进程内存。 */
  database_location: StorageDatabaseLocation;
  /** 宿主可单独路由 Agent 变量；未提供时由本地 Session 库持有。 */
  variable_records?: import("@downcity/type/workspace").StorageRecords;
  /** 同步事务宿主可直接提供命令租约，不经过本机文件、线程和进程池。 */
  acquire_lease?: (read_only: boolean) => import("./AgentSessionRuntime.js").AgentSessionRuntimeLease;
  /** 当前 Workspace 的稳定标识。 */
  workspace_id?: string;
  /** 安全存储诊断接收端，由宿主写入独立日志，不依赖 Session 数据库。 */
  on_diagnostic?: AgentSessionDiagnosticSink;
}

