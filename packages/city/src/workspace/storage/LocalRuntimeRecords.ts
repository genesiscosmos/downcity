/** 本机运行记录复用通用 database_records 的建表、编码与条件更新，不另设 Hook 表或 SQL 协议。 */
import fs from "node:fs";
import path from "node:path";
import type { DatabaseStatement } from "@downcity/downtown";
import type { StorageRecords } from "@downcity/type/workspace";
import { LocalDatabase } from "../../local/database/LocalDatabase.js";
import type { RecordDatabase } from "../../types/workspace/StorageRouter.js";
import { database_records } from "./DatabaseRecords.js";

/** 通用记录适配器只绑定文本键、JSON 字符串和分页整数。 */
function bind(statement: DatabaseStatement) {
  return { sql: statement.sql, params: statement.params.map(value => {
    if (typeof value === "string" || typeof value === "number") return value;
    throw new TypeError("Invalid record parameter");
  }) };
}

/** 每个本地 Provider 只持有一条惰性连接；注入的 StorageRouter 不借用此连接。 */
export class LocalRuntimeRecords {
  private readonly database: LocalDatabase;
  private readonly adapter: RecordDatabase;
  private closed = false;

  constructor(root: string) {
    const filename = path.join(root, "city.db");
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const entry = fs.lstatSync(filename + suffix, { throwIfNoEntry: false });
      if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new Error("Invalid City database file");
    }
    const database = this.database = new LocalDatabase({ filename });
    this.adapter = {
      schema_id: "sqlite",
      execute_ddl: async sql => database.execute_script(sql),
      query: async <T extends Record<string, unknown>>(statement: DatabaseStatement) => ({ ...database.query<T>(bind(statement)), changes: 0 }),
      atomic_if: async (checks, changes) => database.transaction(tx => {
        if (!checks.every(check => tx.query(bind(check)).rows.length === 1)) return false;
        for (const command of changes) tx.execute(bind(command));
        return true;
      }),
      atomic: async statements => database.transaction(tx => statements.map(statement => ({ changes: tx.execute(bind(statement)).changes }))),
    };
  }

  scope(segments: readonly string[]): StorageRecords {
    return database_records(this.adapter, JSON.stringify(["city", ...segments]), () => {
      if (this.closed) throw new Error("City records closed");
    });
  }

  close(): void {
    if (!this.closed) this.database.close();
    this.closed = true;
  }
}
