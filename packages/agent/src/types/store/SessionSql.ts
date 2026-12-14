/** Session SQL 所需的同步最小能力。事务内禁止跨请求等待或持有异步句柄。 */
export type SessionSqlValue = string | number | bigint | null | Uint8Array;
/** 只允许读写当前 Agent 的物理数据库。 */
export interface SessionSql {
  /** 将固定语句与参数分开，驱动不解析或改写业务查询。 */
  prepare(sql: string): SessionStatement;
}
/** 单条预编译或按参数执行的查询。 */
export interface SessionStatement {
  /** 获取第一行；无结果返回 undefined。 */
  get(...args: SessionSqlValue[]): Record<string, SessionSqlValue> | undefined;
  /** 调用方在 SQL 中约束范围的记录集。 */
  all(...args: SessionSqlValue[]): Record<string, SessionSqlValue>[];
  /** 大结果按游标顺序逐行消费。 */
  iterate(...args: SessionSqlValue[]): Iterable<Record<string, SessionSqlValue>>;
  /** changes 只统计当前语句直接修改的行数，不含触发器。 */
  run(...args: SessionSqlValue[]): { /** 命中行数。 */ changes: number | bigint };
}
