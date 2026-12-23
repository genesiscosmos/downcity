/** City 结构化存储装配。数据库由调用者持有，可供多个 City 共享。 */
import type { Database } from "@downcity/downtown";
import type { StorageProvider } from "@downcity/type/workspace";

/** 仅借用数据库的参数化查询、原子写和初始化能力。 */
export type RecordDatabase = Pick<Database, "schema_id" | "query" | "atomic" | "execute_ddl"> & {
  /** 在写事务内要求每条查询恰有一行。条件不成立时无副作用，返回 false。 */
  atomic_if?(checks: readonly import("@downcity/downtown").DatabaseStatement[],
    changes: readonly import("@downcity/downtown").DatabaseStatement[]): Promise<boolean>;
};

/** 路由只在打开作用域时选择一次，不按表或单条命令分发。 */
export interface StorageRouterOptions {
  /** 同库内稳定的数据命名空间；迁移和重启时保持不变。 */
  readonly namespace: string;
  /** 未匹配任何规则时，记录写入此数据库。 */
  readonly database: RecordDatabase;
  /** 路径前缀到数据库的映射，星号匹配一段，最长且更具体的前缀优先。 */
  readonly routes?: Readonly<Record<string, RecordDatabase>>;
  /** 现有文件与会话后端，所有权交给 Router；省略时仅驻留内存。 */
  readonly files?: StorageProvider;
}
