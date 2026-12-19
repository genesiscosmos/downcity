/** City 独有的源码版本目录。只保存已预览源码和激活指针，不保留样例和执行结果。 */
import { isDeepStrictEqual } from "node:util";
import type { JsonValue, StorageProvider } from "@downcity/type";
import { catalog, source_version, type GeneratedCatalog } from "../types/generated/GeneratedPower.js";

/** 条件写入避免两个宿主同时改写已审批的版本。损坏记录不能当作新目录。 */
export class GeneratedStore {
  private snapshot?: JsonValue;
  private readonly records;
  private readonly files;

  constructor(storage: StorageProvider) {
    const path = ["city", "generated"];
    const scope = storage.records ? undefined : storage.open_scope(path);
    this.records = storage.records?.(...path) ?? scope?.records;
    this.files = scope?.files;
  }

  private async read_file(): Promise<JsonValue | undefined> {
    if (!await this.files!.path_exists("catalog.json")) return undefined;
    return JSON.parse((await this.files!.read_file("catalog.json")).toString("utf8"));
  }

  async load(): Promise<GeneratedCatalog> {
    this.snapshot = this.records ? await this.records.get("generated", "catalog") : await this.read_file();
    if (this.snapshot === undefined) return { versions: [], active: {} };
    const value = catalog.parse(this.snapshot);
    for (const entry of value.versions) {
      if (source_version(entry.source) !== entry.version) throw new Error("generated_version_invalid");
    }
    for (const [id, version] of Object.entries(value.active)) {
      if (!value.versions.some(item => item.source.id === id && item.version === version)) throw new Error("generated_catalog_invalid");
    }
    return value;
  }

  async save(value: GeneratedCatalog): Promise<void> {
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > 4194304) throw new Error("generated_catalog_full");
    const next = JSON.parse(text) as JsonValue;
    if (this.records) {
      if (!await this.records.compare_exchange("generated", "catalog", this.snapshot, next)) throw new Error("generated_catalog_changed");
    } else {
      await this.files!.with_file_lock("catalog.lock", async () => {
        if (!isDeepStrictEqual(this.snapshot, await this.read_file())) throw new Error("generated_catalog_changed");
        await this.files!.write_file_atomically("catalog.json", text);
      });
    }
    this.snapshot = next;
  }
}
