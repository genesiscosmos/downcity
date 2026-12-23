/**
 * 作用域内的可移植记录协议。调用者不持有数据库、路径或重新选择作用域的能力。
 * 一个批次绑定同一物理事务；跨作用域的操作不能混入该批次。
 */
import type { JsonValue } from "../json/Json.js";

/** 一个集合中的记录。 */
export interface StorageRecord {
  /** 集合内的唯一业务键，不是文件路径。 */
  readonly key: string;
  /** 完整 JSON 值，null 是合法值，缺失由 undefined 表示。 */
  readonly value: JsonValue;
}

/** 批量写入中的一条命令；insert 遇到已有键必须使整个事务失败。 */
export interface StorageChange {
  /** 当前作用域内的逻辑集合名。 */
  readonly table: string;
  /** 写入的键值或明确的删除指令。 */
  readonly mutation: ({
    /** insert 只允许创建；set 原子创建或替换。 */
    readonly type: "insert" | "set";
  } & StorageRecord) | {
    /** 删除不存在的键也视为成功。 */
    readonly type: "delete";
    /** 待删除的业务键。 */
    readonly key: string;
  };
}

/** 由适配器在打开时绑定作用域，不接受来自业务调用的 SQL。 */
export interface StorageRecords {
  /** 按完整键读取单条记录。 */
  get(table: string, key: string): Promise<JsonValue | undefined>;
  /** 仅在缺失时创建，返回并发竞争后实际存在的值。 */
  ensure(table: string, record: StorageRecord): Promise<JsonValue>;
  /** 按数据库键顺序分页，after 为上页最后一个键，默认 50 条。 */
  list(table: string, after?: string, limit?: number): Promise<StorageRecord[]>;
  /** 删除已有键，返回这次是否实际删除。 */
  remove(table: string, key: string): Promise<boolean>;
  /** 按 JSON 结构原子比较替换；undefined 分别表示预期缺失或删除。 */
  compare_exchange(table: string, key: string, expected: JsonValue | undefined, next: JsonValue | undefined): Promise<boolean>;
  /** 在一个事务内比对全部记录再提交，缺失与 null 不等价。未提供时不能模拟条件批次。 */
  atomic_if?(checks: readonly {
    /** 绑定作用域内待核对的集合。 */
    readonly table: string;
    /** 需要保持不变的记录键。 */
    readonly key: string;
    /** 准备变更时的值；undefined 表示当时不存在。 */
    readonly expected: JsonValue | undefined;
  }[], changes: readonly StorageChange[]): Promise<boolean>;
  /** 在本作用域内按顺序提交所有命令，失败时整体回滚。 */
  atomic(changes: readonly StorageChange[]): Promise<void>;
}
