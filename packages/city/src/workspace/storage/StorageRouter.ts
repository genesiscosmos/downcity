/**
 * City 记录存储路由。结构化记录按完整逻辑域选库，现有文件域由独立 Provider 持有。
 * 只在构造时读取路由表，运行期配置对象的变更不会导致同一作用域被拆到多个库。
 */
import type { StorageProvider, StorageScope, StorageRecords } from "@downcity/type/workspace";
import type { RecordDatabase, StorageRouterOptions } from "../../types/workspace/StorageRouter.js";
import { database_records } from "./DatabaseRecords.js";
import { MemoryStorageProvider } from "./MemoryStorageProvider.js";

function segment(value: string): string {
  if (typeof value !== "string" || !value || value.trim() !== value || value === "." || value === ".." || /[\\/\0]/.test(value)) {
    throw new TypeError("Invalid storage scope segment");
  }
  return value;
}

function check_database(database: RecordDatabase): RecordDatabase {
  if (!["sqlite", "postgresql"].includes(database.schema_id)) throw new Error("Unsupported record database dialect");
  return database;
}

/** 前缀等长时按精确段数量排序；同优先级重叠必须显式消除。 */
function compile_routes(routes: StorageRouterOptions["routes"]) {
  const rules = Object.entries(routes ?? {}).map(([pattern, database]) => {
    const parts = pattern.split("/").map(segment);
    return { parts, exact: parts.filter(part => part !== "*").length, database: check_database(database) };
  });
  for (const [i, rule] of rules.entries()) {
    for (const other of rules.slice(0, i)) {
      if (rule.parts.length === other.parts.length && rule.exact === other.exact &&
          rule.parts.every((part, index) => part === "*" || other.parts[index] === "*" || part === other.parts[index])) {
        throw new Error("Ambiguous storage routes");
      }
    }
  }
  return rules.sort((a, b) => b.parts.length - a.parts.length || b.exact - a.exact);
}

/** 数据库由注入方释放；文件 Provider 随 City 一起关闭。 */
export class StorageRouter implements StorageProvider {
  private readonly files: StorageProvider;
  private readonly routes: ReturnType<typeof compile_routes>;
  private readonly database: RecordDatabase;
  private readonly namespace: string;
  private closing?: Promise<void>;

  constructor(options: StorageRouterOptions) {
    this.namespace = segment(options.namespace);
    this.database = check_database(options.database);
    this.routes = compile_routes(options.routes);
    this.files = options.files ?? new MemoryStorageProvider();
  }

  get root_path(): string { return this.files.root_path; }

  /** 仅打开记录，不创建本机文件目录。 */
  records(...segments: string[]): StorageRecords {
    this.assert_open();
    if (!segments.length) throw new TypeError("Empty storage scope");
    const parts = segments.map(segment);
    const match = this.routes.find(rule => rule.parts.length <= parts.length && rule.parts.every((part, i) => part === "*" || part === parts[i]));
    return database_records(match?.database ?? this.database, JSON.stringify([this.namespace, ...parts]), () => this.assert_open());
  }

  open_scope(segments: readonly string[]): StorageScope {
    const records = this.records(...segments);
    const scope = this.files.open_scope(segments);
    if (scope.records) throw new Error("Cannot overlay another records provider");
    return Object.freeze({ files: scope.files, root_path: scope.root_path, database_location: scope.database_location, records });
  }

  dispose(): Promise<void> {
    return this.closing ??= Promise.resolve().then(() => this.files.dispose?.());
  }

  private assert_open(): void {
    if (this.closing) throw new Error("Storage router closed");
  }
}
