/** City 独有的源码版本目录。只保存已预览源码和激活指针，不保留样例和执行结果。 */
import { isDeepStrictEqual } from "node:util";
import type { JsonValue, StorageProvider } from "@downcity/type";
import { LocalStorageProvider } from "../../workspace/storage/LocalStorageProvider.js";
import { project_documents } from "./ProjectDocuments.js";
import { catalog, project_name, project_version, source_version, type ProjectCatalog } from "./BlockProject.js";

/** 整个 City 共用，包含历史预览、源码、产物、依赖锁和生效指针。 */
const catalog_bytes = 32 * 1024 * 1024;
function check_catalog_size(size: number) {
  if (size > catalog_bytes) throw new Error("generated_catalog_full");
}

/** 条件写入避免两个宿主同时改写已审批的版本。损坏记录不能当作新目录。 */
export class ProjectStore {
  private snapshot?: JsonValue;
  /** 与事务条件同一时刻发布，避免在写入副本期间混用上一代授权。 */
  private bindings: ProjectCatalog["bindings"];
  private readonly records;
  private readonly files;

  private readonly directory?: string;
  private readonly migrate_local: boolean;
  private loaded = false;

  constructor(private readonly storage: StorageProvider) {
    const path = ["city", "generated"];
    const direct = storage.records?.(...path);
    const scope = direct ? undefined : storage.open_scope(path);
    this.migrate_local = !direct && !scope?.records && storage instanceof LocalStorageProvider;
    this.records = direct ?? scope?.records ?? (storage instanceof LocalStorageProvider ? storage.runtime_records(path) : undefined);
    this.files = scope?.files;
    this.directory = scope?.root_path;
  }

  /** 业务事务和版本指针必须共用一个存储域。使用审批开始时的快照作为提交条件。 */
  data_scope(id?: string) {
    if (!this.records?.atomic_if) throw new Error("project_conditional_storage_required");
    return { storage: this.records, binding: id ? this.bindings?.[id] : undefined, fence: { table: "generated", key: "catalog", expected: this.snapshot } };
  }

  /** 仅本地 City 能为 npm 提供私有、可跨重启复用的下载缓存。 */
  npm_cache() {
    if (!(this.storage instanceof LocalStorageProvider)) throw new Error("native_local_storage_required");
    return this.storage.open_scope(["city", "generated", "npm-cache"]).root_path!;
  }

  private async read_file(): Promise<JsonValue | undefined> {
    const files = this.files!;
    const entry = (await files.read_directory(this.directory!)).find(file => file.name === "catalog.json");
    if (!entry) return undefined;
    if (!entry.is_file) throw new Error("generated_catalog_invalid_file");
    // 本地单次有界读取最多 8 MiB；从同一描述符分段读取完整目录。
    const bytes = files.with_file_reader ? await files.with_file_reader(entry.name, async reader => {
      check_catalog_size(reader.size);
      const data = Buffer.alloc(reader.size);
      for (let offset = 0; offset < reader.size; offset += 65536) {
        const length = Math.min(65536, reader.size - offset);
        const chunk = await reader.read(offset, length);
        if (chunk.length !== length) throw new Error("generated_catalog_invalid_file");
        data.set(chunk, offset);
      }
      return data;
    }) : files.read_file_bounded ? await files.read_file_bounded(entry.name, catalog_bytes) : await files.read_file(entry.name);
    check_catalog_size(bytes.length);
    return JSON.parse(bytes.toString("utf8"));
  }

  /** 只有首次打开本机旧库才导入。任何已存在的记录（包括空目录）均优先于备份。 */
  private async read_catalog(): Promise<JsonValue | undefined> {
    if (!this.records) return this.read_file();
    const stored = await this.records.get("generated", "catalog");
    if (!this.migrate_local || stored !== undefined) return stored;
    return this.files!.with_file_lock("catalog.lock", async () => {
      const current = await this.records!.get("generated", "catalog");
      if (current !== undefined) return current;
      const initial = this.validate(await this.read_file());
      const next = JSON.parse(JSON.stringify(initial)) as JsonValue;
      if (await this.records!.compare_exchange("generated", "catalog", undefined, next)) return next;
      const winner = await this.records!.get("generated", "catalog");
      if (winner === undefined) throw new Error("generated_catalog_changed");
      return winner;
    });
  }

  /** 旧摘要必须在原始虚拟路径下验证；不可通过迁移重新签发版本。 */
  private validate(raw: JsonValue | undefined): ProjectCatalog {
    if (raw === undefined) return { versions: [], active: {}, disabled: {} };
    const value = catalog.parse(raw);
    for (const entry of value.versions) {
      if (("project" in entry ? project_version(entry.project, entry.artifact, entry.npm) : source_version(entry.source)) !== entry.version) throw new Error("generated_version_invalid");
    }
    for (const [id, version] of [...Object.entries(value.active), ...Object.entries(value.disabled)]) {
      if (value.active[id] && value.disabled[id]) throw new Error("project_state_conflict");
      if (!value.versions.some(item => project_name(item) === id && item.version === version)) throw new Error("generated_catalog_invalid");
    }
    return value;
  }

  async load(): Promise<ProjectCatalog> {
    this.loaded = false;
    const raw = await this.read_catalog();
    if (raw !== undefined) check_catalog_size(Buffer.byteLength(JSON.stringify(raw)));
    const value = this.validate(raw);
    this.snapshot = raw;
    this.bindings = value.bindings;
    this.loaded = true;
    await this.publish(value, raw);
    return value;
  }

  private async publish(value: ProjectCatalog, expected: JsonValue | undefined, previous?: ProjectCatalog): Promise<void> {
    await project_documents(this.storage, value, async () => {
      const live = this.records ? await this.records.get("generated", "catalog") : await this.read_file();
      return isDeepStrictEqual(live, expected);
    }, previous);
  }

  async save(value: ProjectCatalog): Promise<void> {
    if (!this.loaded) throw new Error("generated_catalog_not_loaded");
    const previous = this.validate(this.snapshot);
    const text = JSON.stringify(value);
    check_catalog_size(Buffer.byteLength(text));
    const next = JSON.parse(text) as JsonValue;
    const verified = this.validate(next);
    if (this.records) {
      if (!await this.records.compare_exchange("generated", "catalog", this.snapshot, next)) throw new Error("generated_catalog_changed");
    } else {
      await this.files!.with_file_lock("catalog.lock", async () => {
        if (!isDeepStrictEqual(this.snapshot, await this.read_file())) throw new Error("generated_catalog_changed");
        await this.files!.write_file_atomically("catalog.json", text);
      });
    }
    this.snapshot = next;
    this.bindings = verified.bindings;
    await this.publish(verified, next, previous);
  }
}
