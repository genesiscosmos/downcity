/**
 * Durable Object 的私有文件域。目录和分块内容分表，文件替换在单次同步事务内发布。
 * 每次仅向所属逻辑域暴露文件方法，不提供项目工具、数据库句柄或跨域路径。
 */
import type { DurableStorage } from "@/types/store/DurableStorage.js";
import type { FileRangeReader, FileSystem, StorageProvider, WorkspaceDirectoryEntry } from "@downcity/type/workspace";

const chunk_size = 64 * 1024;
const schema = `CREATE TABLE IF NOT EXISTS city_files (
  scope TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, version TEXT NOT NULL,
  PRIMARY KEY(scope, name)
);
CREATE TABLE IF NOT EXISTS city_chunks (
  scope TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL, content BLOB NOT NULL,
  PRIMARY KEY(scope, name, position), FOREIGN KEY(scope, name) REFERENCES city_files(scope, name)
    ON DELETE CASCADE ON UPDATE CASCADE
);`;

/** 锁在同一个对象实例内共享，跨请求写入仍由 SQLite 事务提交。 */
const owners = new WeakMap<DurableStorage, Map<string, Promise<void>>>();

function segment(part: string): string {
  if (!part || part === "." || part === ".." || /[\\/\0]/u.test(part)) throw new Error("Invalid storage segment");
  return part;
}

function files_for(storage: DurableStorage, scope: string, locks: Map<string, Promise<void>>): FileSystem {
  const sql = storage.sql;
  const root_path = `/durable/${scope}`;
  const resolve_path = (...parts: string[]) => {
    const path = parts.join("/");
    if (path.startsWith("/") && path !== root_path && !path.startsWith(`${root_path}/`)) throw new Error("Invalid storage path");
    const relative = path.startsWith("/") ? path.slice(root_path.length) : path;
    return [root_path, ...relative.split("/").filter(Boolean).map(segment)].join("/");
  };
  const name_of = (path: string) => resolve_path(path).slice(root_path.length);
  const info = (name: string) => sql.exec("SELECT size,version FROM city_files WHERE scope=? AND name=?", scope, name).toArray()[0];
  const require_file = (name: string) => {
    const row = info(name);
    if (!row || Number(row.size) < 0) throw Object.assign(new Error("File not found"), { code: "ENOENT" });
    return { size: Number(row.size), version: row.version };
  };
  const mkdir = (name: string) => {
    let parent = "";
    for (const part of name.split("/").filter(Boolean)) {
      parent += `/${part}`;
      const row = info(parent);
      if (row && row.size !== -1) throw new Error("Expected directory");
      if (!row) sql.exec("INSERT INTO city_files VALUES (?, ?, -1, '')", scope, parent);
    }
  };
  const write = (path: string, content: string | Uint8Array, append: boolean) => storage.transactionSync(() => {
    const name = name_of(path);
    const old = info(name);
    if (!name || old?.size === -1) throw new Error("Expected file");
    if (!old) mkdir(name.slice(0, name.lastIndexOf("/")));
    const bytes = Buffer.from(content);
    const offset = append && old ? Number(old.size) : 0;
    if (!append && old) sql.exec("DELETE FROM city_chunks WHERE scope=? AND name=?", scope, name);
    sql.exec(`INSERT INTO city_files VALUES (?, ?, ?, ?) ON CONFLICT(scope,name)
      DO UPDATE SET size=excluded.size,version=excluded.version`, scope, name, offset + bytes.length, crypto.randomUUID());
    for (let i = 0; i < bytes.length; i += chunk_size) {
      sql.exec("INSERT INTO city_chunks VALUES (?, ?, ?, ?)", scope, name, offset + i,
        Uint8Array.from(bytes.subarray(i, i + chunk_size)).buffer);
    }
  });
  const read = (name: string, start: number, length: number): Buffer => {
    const output = Buffer.alloc(length);
    let filled = 0;
    const chunks = sql.exec(`SELECT position,content FROM city_chunks WHERE scope=? AND name=?
      AND position>=? AND position<? ORDER BY position`, scope, name, Math.max(0, start - chunk_size + 1), start + length);
    for (const row of chunks) {
      const pos = Number(row.position);
      const bytes = Buffer.from(row.content as ArrayBuffer);
      if (pos + bytes.length <= start) continue;
      if (Math.max(start, pos) !== start + filled) throw new Error("Invalid file chunk");
      filled += bytes.copy(output, filled, Math.max(0, start - pos));
    }
    if (filled !== length) throw new Error("Incomplete file");
    return output;
  };
  const subtree = "scope=? AND (name=? OR substr(name,1,length(?))=?)";
  return Object.freeze<FileSystem>({
    root_path, resolve_path,
    path_exists: async path => { const name = name_of(path); return !name || !!info(name); },
    ensure_directory: async path => storage.transactionSync(() => mkdir(name_of(path))),
    file_size: async path => require_file(name_of(path)).size,
    read_file: async path => { const name = name_of(path); return read(name, 0, require_file(name).size); },
    read_file_bounded: async (path, max, signal) => {
      signal?.throwIfAborted();
      const name = name_of(path);
      const { size } = require_file(name);
      if (!Number.isSafeInteger(max) || max < 1 || size > max) throw new Error("Invalid file budget");
      return read(name, 0, size);
    },
    async with_file_reader<T>(path: string, action: (reader: FileRangeReader) => Promise<T>) {
      const name = name_of(path);
      const { size, version } = require_file(name);
      return action({ size, read: async (start, length) => {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || length < 1 || length > chunk_size || start < 0 || start + length > size) throw new RangeError("Invalid file range");
        if (require_file(name).version !== version) throw new Error("File changed during read");
        return read(name, start, length);
      } });
    },
    write_file_atomically: async (path, bytes) => write(path, bytes, false),
    append_file: async (path, bytes) => write(path, bytes, true),
    remove_path: async path => {
      const name = name_of(path);
      if (!name) throw new Error("Cannot remove storage root");
      sql.exec(`DELETE FROM city_files WHERE ${subtree}`, scope, name, name + "/", name + "/");
    },
    move_path: async (from, to) => storage.transactionSync(() => {
      const src = name_of(from), dest = name_of(to);
      if (!src || !dest || !info(src) || info(dest) || dest.startsWith(src + "/")) throw new Error("Invalid storage move");
      mkdir(dest.slice(0, dest.lastIndexOf("/")));
      sql.exec(`UPDATE city_files SET name=? || substr(name,length(?)+1) WHERE ${subtree}`, dest, src, scope, src, src + "/", src + "/");
    }),
    read_directory: async path => {
      const prefix = name_of(path) + "/";
      const entries: WorkspaceDirectoryEntry[] = [];
      for (const row of sql.exec(`SELECT name,size FROM city_files WHERE scope=? AND substr(name,1,length(?))=?
        AND instr(substr(name,length(?)+1),'/')=0 ORDER BY name`, scope, prefix, prefix, prefix)) {
        entries.push({ name: String(row.name).slice(prefix.length), is_file: row.size !== -1, is_directory: row.size === -1 });
      }
      return entries;
    },
    async with_file_lock<T>(path: string, action: () => Promise<T>) {
      const key = resolve_path(path);
      const pending = (locks.get(key) ?? Promise.resolve()).then(action);
      const tail = pending.then(() => {}, () => {});
      locks.set(key, tail);
      try { return await pending; } finally { if (locks.get(key) === tail) locks.delete(key); }
    },
    async run_file_action() { throw new Error("Private storage has no project tools"); },
    async run_search_action() { throw new Error("Private storage has no project tools"); },
  });
}

/** 所有文件域共享此对象的 SQL 后端，逻辑前缀不会授予子域访问父域的权限。 */
export function durable_files(storage: DurableStorage): StorageProvider {
  storage.sql.exec(schema).toArray();
  const locks = owners.get(storage) ?? new Map<string, Promise<void>>();
  owners.set(storage, locks);
  return { root_path: "/durable", open_scope(parts) {
    if (!parts.length) throw new Error("Empty storage scope");
    const scope = parts.map(part => encodeURIComponent(segment(part))).join("/");
    const files = files_for(storage, scope, locks);
    return { root_path: files.root_path, files, database_location: { type: "memory" } };
  } };
}
