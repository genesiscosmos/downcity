/** 已批准 Worker 工程的可编辑副本。此模块没有注册、审批或执行能力。 */
import { decode_utf8 } from "@downcity/type/workspace";
import { stringify } from "smol-toml";
import type { StorageProvider, StorageScope } from "@downcity/type/workspace";
import { worker_entry } from "../WorkerModule.js";
import { native_file, native_source_bytes, ordered_resources, project_name, type ProjectCatalog, type Revision } from "./BlockProject.js";

/** 只有生效及停用指针可发布副本。预览历史、移除后的版本不能用于恢复安装。 */
function selected(value: ProjectCatalog): Map<string, Revision> {
  const result = new Map<string, Revision>();
  for (const item of value.versions) {
    const id = project_name(item);
    if ((value.active[id] ?? value.disabled[id]) === item.version) result.set(id, item);
  }
  return result;
}

/** 旧入口仅在文件视图映射，源码和导入基准不变。package.json 作为文本保留，不交给宿主包管理器。 */
function documents(item: Revision): Map<string, string> {
  const files = new Map<string, string>();
  const metadata: Record<string, unknown> = { format: "downcity.worker", name: project_name(item), entry: "index.ts" };
  if ("source" in item) {
    const { code, id: _id, ...fields } = item.source;
    Object.assign(metadata, { kind: "legacy-body", ...fields });
    files.set("index.ts", code);
  } else {
    const project = item.project;
    const entry = worker_entry(project.files);
    Object.assign(metadata, { kind: "module", source_entry: entry, ...(project.reads ? { reads: project.reads } : {}) });
    if (project.resources) metadata.resources = ordered_resources(project.resources);
    if (project.instructions) metadata.instructions = Object.fromEntries(Object.entries(project.instructions).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
    for (const filename of Object.keys(project.files).sort()) {
      const content = project.files[filename]!;
      if (filename === "package.json") metadata.package_json = content;
      else if (filename === entry) files.set("index.ts", content);
      else if (filename === "README.md" || native_file.test(filename)) files.set(filename, content);
      else throw new Error("project_document_path_invalid");
    }
  }
  metadata.files = [...files.keys()].sort();
  files.set("block.toml", "# Editable copy only. Preview and approve the complete project to activate changes.\n" + stringify(metadata));
  return files;
}

/** 不跟随父级软链接，亦不把大小写别名当作缺失的文件。 */
async function existing(scope: StorageScope, filename: string): Promise<string | undefined> {
  const { files } = scope;
  let relative = "";
  for (const segment of filename.split("/")) {
    const entries = await files.read_directory(relative || scope.root_path);
    relative = relative ? `${relative}/${segment}` : segment;
    const entry = entries.find(item => item.name === segment);
    if (!entry) {
      if (entries.some(item => item.name.toLowerCase() === segment.toLowerCase()) || await files.path_exists(relative)) throw new Error("project_document_alias");
      return undefined;
    }
    if (relative !== filename) {
      if (!entry.is_directory) throw new Error("project_document_directory_invalid");
    } else if (!entry.is_file) throw new Error("project_document_file_invalid");
  }
  const bytes = files.read_file_bounded ? await files.read_file_bounded(filename, native_source_bytes) : await files.read_file(filename);
  return decode_utf8(bytes);
}

/** 写入前比对整份旧副本。任一文件存在未发布变更则保留整份草稿；不递归清理旧文件。 */
async function publish(scope: StorageScope, item: Revision, previous?: Revision): Promise<void> {
  const before = previous ? documents(previous) : new Map<string, string>();
  const next = documents(item);
  const entries = await scope.files.read_directory(scope.root_path);
  // 受管模块如 src/Block.ts 由下方逐文件精确检查，不能再以旧入口的小写别名探测。
  const managed_entry = [...next.keys()].some(name => name.toLowerCase() === "src/block.ts");
  if (entries.some(entry => ["block.json", ".git", "package.json", ".runtime"].includes(entry.name.toLowerCase()))
    || (!managed_entry && await existing(scope, "src/block.ts") !== undefined)) throw new Error("project_source_conflict");
  if (new Set([...next.keys()].map(name => name.toLowerCase())).size !== next.size) throw new Error("project_document_alias");
  // 旧副本中已移出的辅助模块也可能有本地改动，不能以新版清单隐藏这些草稿。
  for (const [name, content] of before) {
    if (next.has(name)) continue;
    const current = await existing(scope, name);
    if (current !== undefined && current !== content) throw new Error("project_draft_present");
  }
  const writes = new Map<string, string>();
  for (const [name, content] of next) {
    const current = await existing(scope, name);
    if (current === content) continue;
    if (current !== undefined && current !== before.get(name)) throw new Error("project_draft_present");
    writes.set(name, content);
  }
  for (const [name, content] of writes) {
    const current = await existing(scope, name);
    if (current !== undefined && current !== before.get(name)) throw new Error("project_draft_changed");
    await scope.files.write_file_atomically(name, content);
  }
}

/** 所有权威写入已完成。投影失败不能让调用者回滚已提交的激活或重新执行审批。 */
export async function project_documents(storage: StorageProvider, value: ProjectCatalog,
  is_current: () => Promise<boolean>, previous?: ProjectCatalog): Promise<void> {
  const before = previous && selected(previous);
  for (const [id, item] of selected(value)) {
    const old = before?.get(id);
    if (old?.version === item.version) continue;
    try {
      const scope = storage.open_scope(["blocks", id]);
      await scope.files.with_file_lock(".worker-projection.lock", async () => {
        if (!await is_current()) return;
        await publish(scope, item, old);
      });
    } catch {
      console.warn(`[Block] ${id}: editable copy unavailable or changed; approved record retained`);
    }
  }
}
