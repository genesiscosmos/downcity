/**
 * Case 同步事务端口。宿主必须显式注入持久实现；没有端口时 Case 能力不可用。
 * 不允许在事务回调中 await Work、文件、网络或模型。提交事实和通知来源共享同一事务。
 */
export interface CaseTransaction {
  /** 参数化单行读取，返回缺失或普通数据行。 */
  get(sql: string, ...params: (string | number | null)[]): Record<string, unknown> | undefined;
  /** 参数化有序读取。 */
  all(sql: string, ...params: (string | number | null)[]): Record<string, unknown>[];
  /** 参数化写入，返回实际受影响行数，用于 CAS 和 fencing。 */
  run(sql: string, ...params: (string | number | null)[]): number;
}

/** 宿主负责关闭数据库并持有唯一 root 写租约。 */
export interface CaseStore {
  /** 必须明确声明重启后仍保存事实和收件；内存端口不可冒称可靠。 */
  readonly durable: true;
  /** 当前 Case schema 版本；不迁移历史数据。 */
  readonly schema_version: 1;
  /** 同步原子事务，回调抛出则整体回滚。 */
  transaction<T>(handler: (transaction: CaseTransaction) => T): T;
}
