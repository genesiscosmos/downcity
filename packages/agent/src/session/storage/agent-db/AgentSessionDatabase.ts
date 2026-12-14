/**
 * Agent DB 连接拥有者与短事务边界。
 *
 * 仅在存储 Worker、内存模式唯一拥有者或离线隔离工具中创建。只读连接不建库，
 * 写连接只接受目标格式；新库创建必须显式授权。所有业务事务在本线程同步完成，
 * receipt 与变更同事务提交，IPC 丢失后可按 operation_id 查询真实提交事实。
 */
import { existsSync as exists_sync } from "node:fs";
import { randomBytes as random_bytes, randomUUID as random_uuid } from "node:crypto";
import { AgentSessionFileLease } from "./AgentSessionFileLease.js";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentSessionDatabaseMetadata, AgentSessionDatabaseOptions,
} from "@/types/store/AgentSessionDatabase.js";
import { AGENT_SESSION_SCHEMA_SQL, AGENT_SESSION_SCHEMA_VERSION, assert_agent_session_schema } from "./AgentSessionSchema.js";
import { SessionSqlOwner } from "./SessionSqlOwner.js";

/** 一个 Agent 唯一写连接；只读租约可以独立创建只读实例。 */
export class AgentSessionDatabase extends SessionSqlOwner<DatabaseSync> {
  /** 仅存储引擎内部可用的同步连接，不能注入 Session 或宿主 Renderer。 */
  readonly database: DatabaseSync;
  /** 数据库的稳定拥有者与游标签名材料，不作为业务响应导出。 */
  get metadata(): AgentSessionDatabaseMetadata {
    this.assert_open();
    return this.database.prepare(`SELECT agent_id, generation, cursor_secret, first_business_write_at
      FROM storage_metadata WHERE singleton_id = 1`).get() as unknown as AgentSessionDatabaseMetadata;
  }
  private file_lease?: AgentSessionFileLease;
  private closed = false;
  private transaction_active = false;

  constructor(readonly options: AgentSessionDatabaseOptions) {
    super();
    if (!options.agent_id.trim() || (!options.database_path.startsWith("/") && options.database_path !== ":memory:" && !/^[A-Za-z]:[\\/]/u.test(options.database_path))) {
      throw new Error("session_storage_address_invalid");
    }
    const memory = options.database_path === ":memory:";
    const existed = !memory && exists_sync(options.database_path);
    if (memory && options.readonly) throw new Error("session_storage_memory_reader_requires_owner");
    if (!memory && !existed && (options.readonly || !options.allow_create)) {
      throw new Error("session_storage_not_found");
    }
    const database = new DatabaseSync(options.database_path, { readOnly: options.readonly ?? false });
    this.database = database;
    try {
      // 只读连接首次探测也可能争用 WAL 恢复锁，必须在任何 schema 读取前启用有限等待。
      database.exec("PRAGMA busy_timeout = 250;");
      const version = Number(database.prepare("PRAGMA user_version").get()?.user_version ?? 0);
      const empty = version === 0 && !database.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
      if (empty && options.allow_create && !options.readonly && (memory || !existed)) {
        // 已存在的空库可能是截断或未完成转换，必须交给维护流程，不能静默覆写身份。
        database.exec("PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;");
        try {
          database.exec(AGENT_SESSION_SCHEMA_SQL);
          database.prepare(`INSERT INTO storage_metadata
            (singleton_id, agent_id, format_version, generation, cursor_secret, created_at)
            VALUES (1, ?, ?, ?, ?, ?)`)
            .run(options.agent_id, AGENT_SESSION_SCHEMA_VERSION, random_uuid(), random_bytes(32), Date.now());
          database.exec(`PRAGMA user_version = ${AGENT_SESSION_SCHEMA_VERSION}; COMMIT;`);
        } catch (error) { database.exec("ROLLBACK"); throw error; }
      }
      assert_agent_session_schema(database, options.agent_id);
      if (!memory) this.file_lease = AgentSessionFileLease.acquire(options.database_path, options.agent_id, false, Boolean(options.allow_create && !options.readonly));
      database.exec("PRAGMA foreign_keys = ON;");
      if (options.readonly) database.exec("PRAGMA query_only = ON;");
      else if (!memory) {
        database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA wal_autocheckpoint = 1000;");
        if (process.platform === "darwin") database.exec("PRAGMA fullfsync = ON; PRAGMA checkpoint_fullfsync = ON;");
      }
    } catch (error) { database.close(); this.file_lease?.release(); throw error; }
  }

  /** 内存数据不占文件；磁盘占用取 SQLite 自身页统计。 */
  get storage_bytes(): number {
    if (this.options.database_path === ":memory:") return 0;
    return Number(this.database.prepare("PRAGMA page_count").get()?.page_count ?? 0)
      * Number(this.database.prepare("PRAGMA page_size").get()?.page_size ?? 0);
  }

  /** 显式维护时推进世代；已有浏览租约必须关闭并重新打开，禁止继续使用旧签名材料。 */
  rotate_generation(): void {
    if (this.options.readonly) throw new Error("session_storage_readonly");
    this.transaction(true, (database) => {
      const generation = random_uuid();
      const cursor_secret = random_bytes(32);
      database.prepare("UPDATE storage_metadata SET generation = ?, cursor_secret = ? WHERE singleton_id = 1").run(generation, cursor_secret);
    });
  }

  /** 排空由上层调度器负责；连接只在没有事务时关闭。 */
  close(): void {
    if (this.closed) return;
    if (this.transaction_active) throw new Error("session_storage_transaction_active");
    this.database.close();
    this.file_lease?.release();
    this.closed = true;
  }

  /** 不允许 async callback 跨线程或跨外部 I/O 保持事务。 */
  protected transaction<T>(write: boolean, operation: (database: DatabaseSync) => T): T {
    this.assert_open();
    if (this.transaction_active) throw new Error("session_storage_nested_transaction");
    this.database.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    this.transaction_active = true;
    try {
      const result = operation(this.database);
      if (result && typeof (result as { then?: unknown }).then === "function") throw new Error("session_storage_async_transaction_forbidden");
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try { this.database.exec("ROLLBACK"); } catch { /* 原始失败保留，拥有者决定连接隔离。 */ }
      throw error;
    } finally { this.transaction_active = false; }
  }

  protected assert_open(): void {
    if (this.closed) throw new Error("session_storage_closed");
  }
}
