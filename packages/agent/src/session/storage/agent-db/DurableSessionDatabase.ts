/**
 * SQLite Durable Object 内的单 Agent 连接。复用本机 schema、固定命令与幂等回执，
 * 事务由宿主执行，不使用 Node 文件、线程、PRAGMA 或进程全局连接池。
 */
import type { SessionSql, SessionSqlValue } from "@/types/store/SessionSql.js";
import type { DurableStorage, DurableValue } from "@/types/store/DurableStorage.js";
import type { AgentSessionRuntimeLease } from "@/types/store/AgentSessionRuntime.js";
import type { AgentSessionDatabaseMetadata } from "@/types/store/AgentSessionDatabase.js";
import { SessionSqlOwner } from "./SessionSqlOwner.js";
import { execute_agent_session_command, is_agent_session_write_command } from "./AgentSessionCommands.js";
import { AGENT_SESSION_SCHEMA_SQL, AGENT_SESSION_SCHEMA_VERSION } from "./AgentSessionSchema.js";
import { AgentSessionStorageError, agent_session_failure } from "./AgentSessionErrors.js";

function binding(value: SessionSqlValue): DurableValue {
  if (typeof value === "bigint") throw new Error("session_storage_unsupported_integer");
  return value instanceof Uint8Array ? Uint8Array.from(value).buffer : value;
}

/** Cloudflare BLOB 返回 ArrayBuffer；与本机一样以字节视图交给游标签名逻辑。 */
function row_value(row: Record<string, DurableValue>): Record<string, SessionSqlValue> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof ArrayBuffer ? new Uint8Array(value) : value]));
}

function connection(storage: DurableStorage): SessionSql {
  const sql = storage.sql;
  return { prepare(query) {
    const run = (args: SessionSqlValue[]) => sql.exec(query, ...args.map(binding));
    return {
      get(...args) { const row = run(args).toArray()[0]; return row && row_value(row); },
      all(...args) { return run(args).toArray().map(row_value); },
      *iterate(...args) { for (const row of run(args)) yield row_value(row); },
      run(...args) {
        run(args).toArray();
        // rowsWritten 包括索引和触发器；并发校验只认直接改动的行数。
        return { changes: Number(sql.exec("SELECT changes() AS n").toArray()[0]!.n) };
      },
    };
  } };
}

/** 绑定一个 Agent，构造时验证持久身份；租约释放不关闭平台所有的 SQL 连接。 */
export class DurableSessionDatabase extends SessionSqlOwner {
  readonly database: SessionSql;
  readonly options: { /** 对象首次初始化时绑定的唯一 Agent。 */ agent_id: string };
  private active = false;

  constructor(private readonly storage: DurableStorage, agent_id: string) {
    super();
    this.options = { agent_id };
    this.database = connection(storage);
    storage.transactionSync(() => {
      if (!this.database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'storage_metadata'").get()) {
        storage.sql.exec(AGENT_SESSION_SCHEMA_SQL).toArray();
        this.database.prepare(`INSERT INTO storage_metadata
          (singleton_id, agent_id, format_version, generation, cursor_secret, created_at)
          VALUES (1, ?, ?, ?, ?, ?)`).run(agent_id, AGENT_SESSION_SCHEMA_VERSION, crypto.randomUUID(), crypto.getRandomValues(new Uint8Array(32)), Date.now());
      }
      const identity = this.database.prepare("SELECT agent_id, format_version FROM storage_metadata WHERE singleton_id = 1").get();
      if (identity?.agent_id !== agent_id) throw new Error("session_storage_identity_conflict");
      if (identity.format_version !== AGENT_SESSION_SCHEMA_VERSION) throw new Error("session_migration_required");
    });
  }

  get storage_bytes(): number { return this.storage.sql.databaseSize; }
  get metadata(): AgentSessionDatabaseMetadata {
    return this.database.prepare("SELECT agent_id, generation, cursor_secret, first_business_write_at FROM storage_metadata WHERE singleton_id = 1").get() as unknown as AgentSessionDatabaseMetadata;
  }
  protected assert_open(): void { /* 平台拥有连接，访问权由下方独立租约校验。 */ }
  protected transaction<T>(_write: boolean, action: (database: SessionSql) => T): T {
    if (this.active) throw new Error("session_storage_nested_transaction");
    this.active = true;
    try {
      return this.storage.transactionSync(() => {
        const result = action(this.database);
        if (result && typeof (result as { then?: unknown }).then === "function") throw new Error("session_storage_async_transaction_forbidden");
        return result;
      });
    } finally { this.active = false; }
  }

  acquire(read_only: boolean): AgentSessionRuntimeLease {
    let closed = false;
    const execute = <T>(operation: Parameters<typeof execute_agent_session_command>[1], write: boolean): T => {
      if (closed) throw new Error("session_storage_closed");
      if (write !== is_agent_session_write_command(operation) || (write && read_only)) throw new Error("session_storage_readonly");
      try { return execute_agent_session_command(this, operation) as T; }
      catch (error) { throw new AgentSessionStorageError(operation.command, agent_session_failure(error)); }
    };
    return {
      read: async (operation, signal) => { signal?.throwIfAborted(); return execute(operation, false); },
      write: async (_session, operation, options) => {
        options?.signal?.throwIfAborted();
        options?.assert_dispatchable?.();
        return execute(operation, true);
      },
      release: async () => { closed = true; },
    };
  }
}
