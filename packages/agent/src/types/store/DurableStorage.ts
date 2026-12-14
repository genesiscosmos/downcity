/** SQLite Durable Object 的最小结构协议，不要求 Node 宿主安装 Cloudflare 类型。 */
export type DurableValue = string | number | null | ArrayBuffer;
/** 本次 SQL 返回的同步游标，完整消费后才使用写入统计。 */
export interface DurableCursor extends Iterable<Record<string, DurableValue>> {
  /** 消费剩余记录；只用于有界查询。 */
  toArray(): Record<string, DurableValue>[];
}
/** 同一个 Durable Object 的 SQL 和事务入口，不允许把不同对象的句柄拼接。 */
export interface DurableStorage {
  /** 当前对象的专属 SQLite 数据库。 */
  readonly sql: {
    /** 执行参数化语句，不接受外部用户 SQL。 */
    exec(query: string, ...params: DurableValue[]): DurableCursor;
    /** 当前数据库的总字节数。 */
    readonly databaseSize: number;
  };
  /** Cloudflare 负责提交与回滚；闭包只能执行同步操作。 */
  transactionSync<T>(action: () => T): T;
}
