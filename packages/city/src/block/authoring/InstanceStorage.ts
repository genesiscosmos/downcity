/** 原生 Block 的安装级 JSON 存储。优先使用记录事务，纯文件 Provider 按键加锁并原子写入。 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { BlockDefinition, BlockJsonValue, BlockStorage } from "../index.js";

/** 由 City 在初始化前装配，所有 Action 和后台连接共享同一存储。 */
export interface InstanceStorage extends BlockStorage {
  /** 读取 JSON 快照，键不存在时返回 undefined，区别于显式存入的 null。 */
  get(key: string): Promise<BlockJsonValue | undefined>;
  /** 原子替换单个键；不将读取与后续写入合并为事务。 */
  set(key: string, value: BlockJsonValue): Promise<void>;
  /** 删除指定键，返回删除前是否存在。 */
  delete(key: string): Promise<boolean>;
}

/** 安装身份只随实例传给生命周期，不进入公开目录和工程源码。 */
export const installations = new WeakMap<BlockDefinition, string>();
const table = "block_kv";
const key_schema = z.string().min(1).max(256).refine(key => key.trim() === key && !key.includes("\0"));
const json = z.json();

export function instance_storage(storage: BlockStorage): InstanceStorage {
  const { records, files } = storage;
  async function locked<T>(key: string, run: (path: string) => Promise<T>) {
    const name = createHash("sha256").update(JSON.stringify(key)).digest("hex");
    await files.ensure_directory(files.resolve_path(".block-kv"));
    return files.with_file_lock(files.resolve_path(".block-kv", `${name}.lock`), () =>
      run(files.resolve_path(".block-kv", `${name}.json`)));
  }
  return Object.freeze<InstanceStorage>({
    ...storage,
    async get(key) {
      key_schema.parse(key);
      if (records) return records.get(table, key);
      return locked(key, async path => {
        if (!await files.path_exists(path)) return undefined;
        return json.parse(JSON.parse(new TextDecoder().decode(await files.read_file(path))));
      });
    },
    async set(key, value) {
      key_schema.parse(key);
      const snapshot = json.parse(value);
      if (records) return records.atomic([{ table, mutation: { type: "set", key, value: snapshot } }]);
      return locked(key, path => files.write_file_atomically(path, JSON.stringify(snapshot)));
    },
    async delete(key) {
      key_schema.parse(key);
      if (records) return records.remove(table, key);
      return locked(key, async path => {
        if (!await files.path_exists(path)) return false;
        await files.remove_path(path);
        return true;
      });
    },
  });
}
