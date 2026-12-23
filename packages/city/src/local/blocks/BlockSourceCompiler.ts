/**
 * 固定版本 esbuild 源码快照编译。准备阶段只读取源码，不导入入口。
 * Node 输出按代次隔离，宿主 SDK 使用明确模块地址，快照校验覆盖实际产物。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { builtinModules } from "node:module";
import { build, version as esbuild_version } from "esbuild";
import type { BlockOrigin, BlockSourceSnapshot, BlockSourcePreparationOptions } from "../types/BlockSource.js";
import { fetch_block_source } from "./BlockOrigin.js";
import { hash_block_source_dependencies } from "./BlockSourceDependencyIntegrity.js";
import { assert_block_source_sdk_contract } from "./BlockSourceSdkContract.js";
import { prepare_block_source_dependencies } from "./BlockSourceDependencies.js";
import { read_block_manifest, resolve_block_entry } from "./BlockManifest.js";
import { read_block_renderer_declarations } from "./BlockRendererDeclaration.js";
import { DESKTOP_REACT_RENDERER_PROTOCOL } from "../../block/RendererBindings.js";
import { compile_desktop_react_renderer, BLOCK_SOURCE_BROWSER_MODULES } from "./DesktopReactRendererCompiler.js";
import { BlockSourceFailure } from "./BlockSourceError.js";

export const BLOCK_SOURCE_COMPILER_VERSION = "esbuild-0.28.1-block-v1";
const ignored_directories = new Set([".git", "node_modules", ".downcity"]);
const ignored_root_entries = new Set(["dist", "data", ".runtime", "config.toml"]);

/** 在同一文件系统内准备、编译并原子发布一份完整快照。 */
export async function prepare_block_source_snapshot(source: BlockOrigin, options: BlockSourcePreparationOptions): Promise<BlockSourceSnapshot> {
  if (esbuild_version !== "0.28.1") throw new BlockSourceFailure("compiler_incompatible", "Host Block compiler version is incompatible", "compile");
  const cache_path = path.join(options.root_path, "blocks", options.block_id, "dist");
  if (options.previous_snapshot && options.previous_snapshot.configuration_version === options.configuration_version) {
    const previous = path.join(cache_path, options.previous_snapshot.snapshot_id);
    try {
      await verify_block_source_snapshot(previous, options.previous_snapshot, options.host_modules);
      const current_files = await read_block_source_files(path.join(options.root_path, "blocks", options.block_id), options.signal);
      const previous_files = await read_block_source_files(path.join(previous, "source"), options.signal);
      // A generated lockfile is build-owned; compare only current author files and reject removed author files.
      const generated_locks = new Set(["package-lock.json", "pnpm-lock.yaml"]);
      const previous_names = [...previous_files.keys()].filter((name) => !generated_locks.has(name) || current_files.has(name));
      if (current_files.size === previous_names.length && [...current_files].every(([name, contents]) => contents.equals(previous_files.get(name) ?? Buffer.alloc(0)))) return options.previous_snapshot;
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!(error instanceof BlockSourceFailure && error.code === "snapshot_invalid")) throw error;
    }
  }
  const snapshot_id = randomUUID();
  const staging_path = path.join(cache_path, `.preparing-${snapshot_id}`);
  const source_path = path.join(staging_path, "source");
  await fs.mkdir(staging_path, { recursive: true, mode: 0o700 });
  try {
    options.signal?.throwIfAborted();
    const commit = source.revision;
    const canonical = path.join(options.root_path, "blocks", options.block_id);
    await copy_consistent_source(canonical, source_path, options.signal);
    const block_manifest = await read_block_manifest(source_path);
    if (block_manifest.id && block_manifest.id !== options.block_id) throw new BlockSourceFailure("block_id_conflict", "block.json ID must equal the Block directory ID", "source", 2);
    const backend_entry = await resolve_block_entry(source_path, block_manifest.main ?? "src/block.ts");
    let name = path.basename(source.location).replace(/\.git$/u, "");
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(source_path, "package.json"), "utf8"));
      if (typeof manifest.name === "string" && manifest.name.trim()) name = manifest.name;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw new BlockSourceFailure("dependencies_invalid", "package.json must contain valid JSON", "dependencies", 2);
    }
    if (options.previous_snapshot) await reuse_dependency_resolution(source_path, path.join(cache_path, options.previous_snapshot.snapshot_id), options.previous_snapshot);
    await assert_block_source_sdk_contract(source_path, options.host_modules);
    await prepare_block_source_dependencies(source_path, options.signal);
    const real_source_path = await fs.realpath(source_path);
    const manifest = await fs.readFile(path.join(source_path, "package.json"), "utf8").then((text) => JSON.parse(text), () => ({}));
    const declared_dependencies = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }));
    options.signal?.throwIfAborted();
    await build({
      entryPoints: [backend_entry], outfile: path.join(staging_path, "node", "block.mjs"),
      bundle: true, platform: "node", format: "esm", target: "node24", logLevel: "silent", metafile: true,
      loader: { ".png": "file", ".jpg": "file", ".svg": "file", ".woff2": "file" },
      plugins: [{
        name: "downcity-host-and-contributions-boundary",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, async (args) => {
            if (args.pluginData === "downcity-resolved") return;
            if (builtinModules.includes(args.path) || args.path.startsWith("node:")) return { path: args.path, external: true };
            const host_module = options.host_modules[args.path];
            if (host_module) return { path: pathToFileURL(host_module).href, external: true };
            if (args.path.startsWith("@downcity/")) throw new Error("SDK module is not exposed by this host");
            if (!args.path.startsWith(".") && !path.isAbsolute(args.path) && !args.path.startsWith("#")) {
              const package_name = args.path.startsWith("@") ? args.path.split("/").slice(0, 2).join("/") : args.path.split("/")[0]!;
              const dependency_importer = args.importer.split(path.sep).includes("node_modules");
              if (!dependency_importer && !declared_dependencies.has(package_name)) throw new Error("Package dependency must be declared in package.json");
            }
            const result = await builder.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, kind: args.kind, pluginData: "downcity-resolved" });
            if (result.errors.length) return result;
            if (result.external) return result;
            const actual = await fs.realpath(result.path);
            if (!is_inside(real_source_path, actual)) throw new Error("Import must stay inside the Block source");
            return { path: actual };
          });
        },
      }],
    }).catch((error: unknown) => {
      if (error instanceof BlockSourceFailure) throw error;
      throw new BlockSourceFailure("compile_failed", error instanceof Error ? error.message : String(error), "compile", 2);
    });
    const renderers = await read_block_renderer_declarations(source_path);
    const renderer_artifacts: Record<string, Omit<import("../types/BlockSourceRenderer.js").BlockSourceRendererArtifact, "directory"> & { /** Directory relative to the immutable build root. */ directory: string }> = {};
    for (const [protocol_id, binding] of Object.entries(renderers)) {
      if (protocol_id !== DESKTOP_REACT_RENDERER_PROTOCOL) continue;
      const artifact = await compile_desktop_react_renderer({ source_path, output_path: path.join(staging_path, "browser", protocol_id), entry: binding.entry, resources: binding.resources, resource_base_url: "", runtime_modules: BLOCK_SOURCE_BROWSER_MODULES });
      renderer_artifacts[protocol_id] = { ...artifact, directory: path.relative(staging_path, artifact.directory) };
    }
    let icon: string | undefined = block_manifest.icon;
    let icon_artifact: import("../types/BlockSourceRenderer.js").BlockSourceRendererArtifact | undefined;
    if (icon && !/^https?:\/\//iu.test(icon)) {
      const filename = await resolve_block_entry(source_path, icon);
      const suffix = path.extname(filename).toLowerCase();
      if (![".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(suffix)) throw new Error("Block icon must be an image");
      const relative = `icon${suffix}`;
      const contents = await fs.readFile(filename);
      await fs.mkdir(path.join(staging_path, "assets"), { recursive: true });
      await fs.writeFile(path.join(staging_path, "assets", relative), contents, { mode: 0o600 });
      icon_artifact = { directory: "assets", entry: relative, files: { [relative]: createHash("sha256").update(contents).digest("hex") }, styles: [] };
      icon = relative;
    }
    await fs.writeFile(path.join(staging_path, "renderers.json"), JSON.stringify({ renderers, artifacts: renderer_artifacts, icon, icon_artifact }), { mode: 0o600 });
    const integrity = await hash_block_source_tree(staging_path);
    const snapshot: BlockSourceSnapshot = { snapshot_id, integrity, entry: "node/block.mjs", name, ...(commit ? { commit } : {}), compiler_version: BLOCK_SOURCE_COMPILER_VERSION, dependency_integrity: await hash_block_source_dependencies(source_path), sdk_signature: await block_source_sdk_signature(options.host_modules), configuration_version: options.configuration_version, created_at: new Date().toISOString() };
    await fs.writeFile(path.join(staging_path, "snapshot.json"), JSON.stringify(snapshot), { mode: 0o600 });
    await fs.rename(staging_path, path.join(cache_path, snapshot_id));
    return snapshot;
  } catch (error) {
    await fs.rm(staging_path, { recursive: true, force: true });
    throw error;
  }
}

/** 校验完整快照，不在损坏时回退到原目录。 */
export async function verify_block_source_snapshot(directory: string, snapshot: BlockSourceSnapshot, host_modules?: Readonly<Record<string, string>>): Promise<void> {
  try {
    if (snapshot.dependency_integrity !== await hash_block_source_dependencies(path.join(directory, "source"))) throw new Error();
    if (host_modules && snapshot.sdk_signature !== await block_source_sdk_signature(host_modules)) throw new Error();
    if (snapshot.compiler_version !== BLOCK_SOURCE_COMPILER_VERSION || !is_inside(directory, path.resolve(directory, snapshot.entry)) || await hash_block_source_tree(directory) !== snapshot.integrity) throw new Error();
  } catch { throw new BlockSourceFailure("snapshot_invalid", "BlockSource snapshot is missing, damaged or incompatible; reload the contributions", "load"); }
}

/** 宿主 SDK 位置和版本同时绑定，升级或移动安装后要求显式重新加载。 */
async function block_source_sdk_signature(host_modules: Readonly<Record<string, string>>): Promise<string> {
  const hash = createHash("sha256");
  for (const [specifier, filename] of Object.entries(host_modules).sort(([left], [right]) => left.localeCompare(right))) {
    hash.update(`${specifier}\0${filename}\0`);
    hash.update(await fs.readFile(filename));
    let directory = path.dirname(filename);
    while (directory !== path.dirname(directory)) {
      const manifest = await fs.readFile(path.join(directory, "package.json"), "utf8").catch(() => null);
      if (manifest) { hash.update(manifest); break; }
      directory = path.dirname(directory);
    }
  }
  return hash.digest("hex");
}

/** 两次独立采集匹配才接受快照，避免不同版本源码混合。 */
async function copy_consistent_source(source: string, destination: string, signal?: AbortSignal): Promise<void> {
  const first = await read_block_source_files(source, signal);
  await fs.mkdir(destination, { recursive: true });
  for (const [relative, content] of first) {
    const filename = path.join(destination, relative);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, content);
  }
  const second = await read_block_source_files(source, signal);
  if (first.size !== second.size || [...first].some(([name, contents]) => !contents.equals(second.get(name) ?? Buffer.alloc(0)))) throw new BlockSourceFailure("source_changed", "Source files changed while preparing the snapshot; retry", "source");
}

/** 相对符号链接只能指向根内，循环由祖先真实路径检测。 */
export async function read_block_source_files(root: string, signal?: AbortSignal): Promise<Map<string, Buffer>> {
  const result = new Map<string, Buffer>();
  const real_root = await fs.realpath(root);
  async function visit(relative: string, ancestors: Set<string>): Promise<void> {
    signal?.throwIfAborted();
    const actual = await fs.realpath(path.join(root, relative));
    if (actual !== real_root && !is_inside(real_root, actual)) throw new BlockSourceFailure("source_symlink_external", "A source symlink points outside the contributions", "source", 2, { file: relative });
    const stats = await fs.stat(actual);
    if (stats.isDirectory()) {
      if (ancestors.has(actual)) throw new BlockSourceFailure("source_symlink_cycle", "Block source contains a cyclic symlink", "source", 2, { file: relative });
      const next = new Set([...ancestors, actual]);
      for (const name of (await fs.readdir(actual)).sort()) {
        if (!ignored_directories.has(name) && (relative !== "" || !ignored_root_entries.has(name))) await visit(path.join(relative, name), next);
      }
    } else if (stats.isFile()) {
      result.set(relative, await fs.readFile(actual));
    } else throw new BlockSourceFailure("source_file_unsupported", "Block source contains an unsupported filesystem entry", "source", 2, { file: relative });
  }
  await visit("", new Set());
  return result;
}

/** 散列 Node 产物和固定源码；依赖使用独立摘要，浏览器恢复编译前一并校验。 */
export async function hash_block_source_tree(root: string): Promise<string> {
  const hash = createHash("sha256");
  async function visit(relative: string): Promise<void> {
    for (const entry of (await fs.readdir(path.join(root, relative), { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.name === "node_modules" || entry.name === "snapshot.json") continue;
      const name = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Snapshot symlinks are not allowed");
      if (entry.isDirectory()) await visit(name);
      else { hash.update(name.split(path.sep).join("/")); hash.update("\0"); hash.update(await fs.readFile(path.join(root, name))); hash.update("\0"); }
    }
  }
  await visit("");
  return `sha256-${hash.digest("hex")}`;
}

/** 无锁 Block 来源在声明兼容时沿用上次实际解析，不在普通重载时暗中升级依赖。 */
async function reuse_dependency_resolution(source_path: string, previous_path: string, previous: BlockSourceSnapshot): Promise<void> {
  const names = await fs.readdir(source_path);
  if (names.some((name) => ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "npm-shrinkwrap.json"].includes(name))) return;
  try {
    await verify_block_source_snapshot(previous_path, previous);
    const current = JSON.parse(await fs.readFile(path.join(source_path, "package.json"), "utf8"));
    const old = JSON.parse(await fs.readFile(path.join(previous_path, "source", "package.json"), "utf8"));
    const dependency_key = (manifest: Record<string, unknown>) => JSON.stringify(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "packageManager"].map((field) => {
      const value = manifest[field];
      return value && typeof value === "object" ? Object.entries(value).sort(([left], [right]) => left.localeCompare(right)) : value;
    }));
    if (dependency_key(current) !== dependency_key(old)) return;
    for (const name of ["package-lock.json", "pnpm-lock.yaml"]) {
      const lock = await fs.readFile(path.join(previous_path, "source", name)).catch(() => null);
      if (lock) { await fs.writeFile(path.join(source_path, name), lock); return; }
    }
  } catch (error) {
    // 缺少旧缓存不阻止显式重载重新准备，旧运行完整性仍由宿主加载前独立校验。
    if (error instanceof BlockSourceFailure && error.code !== "snapshot_invalid") throw error;
  }
}

/** 避免路径前缀误认相邻目录。 */
function is_inside(root: string, filename: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(filename));
  return Boolean(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
