/**
 * 共享 downcity.db 的持久 Case 事务适配器。
 * 连接和 root 写租约由 ResourceStore/宿主持有；本对象不隐式打开真实数据根、不装配 Agent。
 */
import { assert_case_schema } from "../database/CaseSchema.js";
import type { LocalDatabase } from "../database/LocalDatabase.js";
import type { CaseStore, CaseTransaction } from "../../case/types/CaseStore.js";

/** 当前 schema 上的同步事务适配，不拥有连接生命周期。 */
export class LocalCaseStore implements CaseStore {
  readonly durable = true as const;
  readonly schema_version = 1 as const;
  constructor(private readonly database: LocalDatabase) { assert_case_schema(database); }

  /** 包括历史参与的强引用摘要，删除主体不得使来源失真。 */
  agent_references(agent_id: string): Record<string, unknown>[] {
    return this.database.prepare("SELECT DISTINCT session_id, participant_id FROM case_participants WHERE json_extract(data, '$.kind') = 'agent' AND json_extract(data, '$.actor_id') = ?")
      .all(agent_id).map(row => ({ kind: "case", ...row }));
  }

  transaction<T>(handler: (transaction: CaseTransaction) => T): T {
    return this.database.transaction(() => handler({
      get: (sql, ...params) => this.database.prepare(sql).get(...params),
      all: (sql, ...params) => this.database.prepare(sql).all(...params),
      run: (sql, ...params) => Number(this.database.prepare(sql).run(...params).changes),
    }));
  }
}
