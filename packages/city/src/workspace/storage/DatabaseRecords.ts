/**
 * 用已有 Database Adapter 提供逻辑集合。表名、作用域、业务键全部作为参数绑定。
 * 只返回闭包能力；调用方不能从记录端口取得裸连接或切换作用域。
 */
import type { DatabaseStatement } from "@downcity/downtown";
import type { JsonValue } from "@downcity/type";
import type { StorageRecords } from "@downcity/type/workspace";
import type { RecordDatabase } from "../../types/workspace/StorageRouter.js";

const schema = `CREATE TABLE IF NOT EXISTS downcity_records (
  scope_id TEXT NOT NULL, collection TEXT NOT NULL, record_key TEXT NOT NULL,
  payload TEXT NOT NULL, PRIMARY KEY (scope_id, collection, record_key)
)`;
const insert = "INSERT INTO downcity_records (scope_id, collection, record_key, payload) VALUES (?, ?, ?, ?)";
const predicate = "scope_id = ? AND collection = ? AND record_key = ?";
const prepared = new WeakMap<RecordDatabase, Promise<void>>();

/** 同一连接共享首次初始化，失败后允许重新尝试。 */
function initialize(database: RecordDatabase): Promise<void> {
  let ready = prepared.get(database);
  if (!ready) {
    ready = database.execute_ddl(schema).catch(error => { prepared.delete(database); throw error; });
    prepared.set(database, ready);
  }
  return ready;
}

function identifier(value: string): string {
  if (typeof value !== "string" || !value || value.includes("\0")) throw new TypeError("Invalid storage identifier");
  return value;
}

function encode(value: JsonValue): string {
  return JSON.stringify(value, (_key, item) => {
    if (["undefined", "function", "symbol"].includes(typeof item) || (typeof item === "number" && !Number.isFinite(item))) {
      throw new TypeError("Storage values must be JSON");
    }
    // 对象按键稳定编码，避免字段顺序不同造成原子比较误判。数组保留顺序。
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
    }
    return item;
  });
}

/** 打开固定的事务域，SQL 操作在首次读写时才触发。 */
export function database_records(database: RecordDatabase, scope_id: string, assert_open: () => void): StorageRecords {
  const bind = (sql: string, ...params: unknown[]): DatabaseStatement => {
    let index = 0;
    return { sql: database.schema_id === "postgresql" ? sql.replace(/\?/g, () => `$${++index}`) : sql, params };
  };
  const statement = (sql: string, ...params: unknown[]) => bind(sql, scope_id, ...params);
  const ready = async () => {
    assert_open();
    await initialize(database);
    assert_open();
  };
  const get: StorageRecords["get"] = async (table, key) => {
    const query = statement(`SELECT payload FROM downcity_records WHERE ${predicate}`, identifier(table), identifier(key));
    await ready();
    const { rows } = await database.query<{ payload: string }>(query);
    return rows.length ? JSON.parse(rows[0]!.payload) : undefined;
  };
  const change = async (command: DatabaseStatement) => {
    await ready();
    const [result] = await database.atomic([command]);
    return result!.changes === 1;
  };
  const mutations = (changes: Parameters<StorageRecords["atomic"]>[0]) => changes.map(({ table, mutation }) => {
        const keys = [identifier(table), identifier(mutation.key)];
        switch (mutation.type) {
          case "delete": return statement(`DELETE FROM downcity_records WHERE ${predicate}`, ...keys);
          case "insert": return statement(insert, ...keys, encode(mutation.value));
          case "set": return statement(`${insert} ON CONFLICT (scope_id, collection, record_key) DO UPDATE SET payload = excluded.payload`, ...keys, encode(mutation.value));
          default: throw new TypeError("Unknown storage mutation");
        }
      });
  const records: StorageRecords = {
    ...(database.atomic_if ? {
      async atomic_if(checks, changes) {
        const queries = checks.map(({ table, key, expected }) => {
          const keys = [identifier(table), identifier(key)];
          return expected === undefined
            ? statement(`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM downcity_records WHERE ${predicate})`, ...keys)
            : statement(`SELECT 1 FROM downcity_records WHERE ${predicate} AND payload = ?`, ...keys, encode(expected));
        });
        const commands = mutations(changes);
        await ready();
        return database.atomic_if!(queries, commands);
      },
    } : {}),
    get,
    async ensure(table, record) {
      const key = identifier(record.key);
      const command = statement(`${insert} ON CONFLICT DO NOTHING`, identifier(table), key, encode(record.value));
      await ready();
      await database.atomic([command]);
      const value = await get(table, key);
      if (value === undefined) throw new Error("Record removed during initialization");
      return value;
    },
    async list(table, after, limit = 50) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Storage page size must be 1..500");
      const cursor = after === undefined ? [] : [identifier(after)];
      const query = statement(`SELECT record_key, payload FROM downcity_records WHERE scope_id = ? AND collection = ?
        ${cursor.length ? "AND record_key > ?" : ""} ORDER BY record_key LIMIT ?`, identifier(table), ...cursor, limit);
      await ready();
      const { rows } = await database.query<{ record_key: string; payload: string }>(query);
      return rows.map(row => ({ key: row.record_key, value: JSON.parse(row.payload) }));
    },
    async remove(table, key) {
      return change(statement(`DELETE FROM downcity_records WHERE ${predicate}`, identifier(table), identifier(key)));
    },
    async compare_exchange(table, key, expected, next) {
      const keys = [identifier(table), identifier(key)];
      if (expected === undefined) {
        if (next === undefined) return (await get(table, key)) === undefined;
        return change(statement(`${insert} ON CONFLICT DO NOTHING`, ...keys, encode(next)));
      }
      // 比较条件和写入在同一 SQL 中完成，不能先读再由宿主判断并写回。
      if (next === undefined) return change(statement(`DELETE FROM downcity_records WHERE ${predicate} AND payload = ?`, ...keys, encode(expected)));
      return change(bind(`UPDATE downcity_records SET payload = ? WHERE ${predicate} AND payload = ?`,
        encode(next), scope_id, ...keys, encode(expected)));
    },
    async atomic(changes) {
      const commands = mutations(changes);
      await ready();
      await database.atomic(commands);
    },
  };
  return Object.freeze(records);
}
