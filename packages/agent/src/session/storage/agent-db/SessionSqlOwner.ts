/** 所有 SQLite 宿主共享的事务与幂等回执语义。具体宿主负责事务机制和连接所有权。 */
import type { SessionSql } from "@/types/store/SessionSql.js";
import type { AgentSessionDatabaseMetadata, AgentSessionDatabaseOptions, AgentSessionOperationReceipt } from "@/types/store/AgentSessionDatabase.js";
import { storage_digest } from "./AgentSessionCursor.js";

/** 同步执行一次领域命令，回执与写入必须在同一个事务中持久化。 */
export abstract class SessionSqlOwner<DB extends SessionSql = SessionSql> {
  abstract readonly database: DB;
  abstract readonly options: Pick<AgentSessionDatabaseOptions, "agent_id" | "readonly">;
  abstract readonly metadata: AgentSessionDatabaseMetadata;
  abstract readonly storage_bytes: number;
  protected abstract assert_open(): void;
  protected abstract transaction<T>(write: boolean, operation: (database: DB) => T): T;

  /** 目录页、COUNT 和当前页 Parts 必须在一个短读事务中读取。 */
  read<T>(operation: (database: DB) => T): T {
    return this.transaction(false, operation);
  }

  /** 幂等写入；receipt 内容仅保存小型结果，不能复制 canonical 正文。 */
  write<T>(operation_id: string, request: unknown, operation: (database: DB) => T, session_id?: string): T {
    if (this.options.readonly) throw new Error("session_storage_readonly");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(operation_id)) {
      throw new Error("session_storage_operation_id_invalid");
    }
    const request_hash = storage_digest(request);
    return this.transaction(true, (database) => {
      this.assert_current_operation(operation_id);
      const existing = database.prepare("SELECT request_hash, result FROM operation_receipts WHERE operation_id = ?").get(operation_id);
      if (existing) {
        if (existing.request_hash !== request_hash) throw new Error("session_storage_operation_conflict");
        return JSON.parse(String(existing.result)) as T;
      }
      const result = operation(database);
      const serialized = JSON.stringify(result);
      if (serialized === undefined || Buffer.byteLength(serialized) > 64 * 1024) {
        throw new Error("session_storage_receipt_invalid");
      }
      const committed_at = Date.now();
      // ensure 的实际目标可能是另一并发请求选中的会话，确认绑定已提交结果而非候选。
      const result_session_id = result && typeof result === "object" && "session_id" in result
        && typeof result.session_id === "string" ? result.session_id : session_id;
      database.prepare("INSERT INTO operation_receipts(operation_id, request_hash, session_id, result, committed_at) VALUES (?, ?, ?, ?, ?)")
        .run(operation_id, request_hash, result_session_id ?? null, serialized, committed_at);
      database.prepare("UPDATE storage_metadata SET first_business_write_at = COALESCE(first_business_write_at, ?) WHERE singleton_id = 1")
        .run(committed_at);
      return result;
    });
  }

  /** 查询幂等提交事实；缺失只表示当前快照未见 receipt，不能推断失联写者已回滚。 */
  receipt(operation_id: string): AgentSessionOperationReceipt | null {
    this.assert_open();
    this.assert_current_operation(operation_id);
    const row = this.database.prepare("SELECT request_hash, result, committed_at FROM operation_receipts WHERE operation_id = ?").get(operation_id);
    return row ? { request_hash: String(row.request_hash), result: JSON.parse(String(row.result)), committed_at: Number(row.committed_at) } : null;
  }

  /** 旧协议摘要只属于审计记录，不能恢复为新格式操作。 */
  private assert_current_operation(operation_id: string): void {
    if (this.database.prepare("SELECT 1 FROM legacy_operation_ids WHERE operation_id = ?").get(operation_id)) {
      throw new Error("session_operation_legacy_audit");
    }
  }

}
