/**
 * 原生工程在预览时静态编译，安装、恢复和回滚加载已批准的同一份 ESM。
 * 每次使用独立的临时目录，持久化由 ProjectStore 管理，按批准的 npm 快照离线恢复依赖。
 */
import { realpath, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { isBuiltin, createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { block_declarations } from "../authoring/BlockDeclarations.js";
import { compile_package } from "../authoring/PackageProgram.js";
import { Block, installation_checks } from "../authoring/Block.js";
import type { BlockGet } from "../authoring/Signature.js";
import type { BlockDefinition, BlockJsonObject } from "../index.js";
import { has_default_class } from "../authoring/InspectBlock.js";
import { native_manifest, prepare_native } from "./NativeDependencies.js";
import { native_file, native_artifact_bytes, project_schema, project_version, type BlockProject, type ProjectSubmission, type NativeSnapshot } from "./BlockProject.js";
import type { NetworkPort } from "./ProjectNetwork.js";
import { listen_socket } from "./ProjectSocket.js";

import { native_modules } from "../authoring/NativeModules.js";


/** 识别简写入口，不执行或导入源码。 */
function shorthand(files: BlockProject["files"]) {
  const entry = files["index.ts"];
  return !!entry && has_default_class(ts.createSourceFile("index.ts", entry, ts.ScriptTarget.ES2022));
}

/** 重新编辑时显式保留隔离类的原权限，不修改历史快照及摘要。 */
export function editable_project(project: BlockProject) {
  return !project.execution && shorthand(project.files) ? { ...project, execution: "isolated" as const } : project;
}

/** 只对新提交推断执行方式。历史目录中缺少 execution 始终表示隔离版本。 */
export function submitted_project(input: ProjectSubmission): BlockProject {
  // 在推断简写类之前校验原始提交，预览、安装和更新共用同一入口。
  const { execution, ...project } = project_schema.parse(input);
  if (execution === "isolated") return project;
  if (execution === "native" || shorthand(project.files))
    return { ...project, execution: "native" };
  return project;
}

/** 预览期只解析提交的相对模块、固定 SDK、Node 内置模块和声明的 npm 包，不执行作者代码。 */
function dependencies(files: BlockProject["files"], declared: Record<string, string>) {
  const imports = new Set<string>();
  for (const [name, text] of Object.entries(files)) {
    if (name === "package.json") continue;
    if (!native_file.test(name)) throw new Error(`native_path_invalid: ${name}`);
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true);
    if (file.referencedFiles.length || file.typeReferenceDirectives.length || file.libReferenceDirectives.length || file.hasNoDefaultLib)
      throw new Error("native_reference_unsupported");
    function visit(node: ts.Node) {
      if (ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword)
        throw new Error("native_static_import_required");
      // 类型查询不会加载模块，但与普通静态导入使用同一来源约束。
      const target = ts.isImportTypeNode(node)
        ? (ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument)
        : ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : undefined;
      if (target) {
        if (!ts.isStringLiteral(target)) throw new Error("native_static_import_required");
        const spec = target.text;
        const pkg = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
        if (Object.hasOwn(declared, pkg) && !spec.includes("..") && /^[a-zA-Z0-9@_./-]+$/u.test(spec)) imports.add(spec);
        else if (Object.hasOwn(native_modules, spec) || (spec.startsWith("node:") && isBuiltin(spec))) imports.add(spec);
        else {
          const relative = path.posix.join(path.posix.dirname(name), spec).replace(/\.js$/u, ".ts");
          if (!/^\.{1,2}\/[a-zA-Z0-9_./-]+$/u.test(spec) || !Object.hasOwn(files, relative))
            throw new Error(`native_dependency_unavailable: ${spec}`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return [...imports].sort();
}

/** 只返回静态接口。原生模块在批准前不能通过样本预览求值。 */
export async function preview_native(project: BlockProject, signal: AbortSignal, cache: () => string, blocks: readonly BlockDefinition[]) {
  if (!project.files["index.ts"] || project.resources || project.instructions || project.reads) throw new Error("native_class_project_required");
  const declared = native_manifest(project.files["package.json"]);
  const imports = dependencies(project.files, declared);
  const dir = await mkdtemp(path.join(tmpdir(), "city-build-"));
  try {
    const packages = Object.keys(declared).length ? await prepare_native(dir, cache(), declared, signal) : undefined;
    for (const [name, text] of Object.entries(project.files)) {
      if (name === "package.json") continue;
      const file = path.join(dir, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text, { flag: "wx" });
    }
    // Node 全局变量始终可用，不应因是否导入其他模块而改变。
    const types = [createRequire(import.meta.url).resolve("@types/node/package.json").replace(/package\.json$/u, "index.d.ts")];
    const declarations = path.join(await realpath(dir), "city.d.ts");
    await writeFile(declarations, block_declarations(blocks), { flag: "wx" });
    const { esm, plan } = await compile_package({ name: project.name, entry: path.join(dir, "index.ts"), types, declarations },
      fileURLToPath(new URL("../index.d.ts", import.meta.url)));
    if (Buffer.byteLength(esm) > native_artifact_bytes) throw new Error("native_artifact_limit");
    return { esm, imports, plan, packages };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** 以包自引用绑定当前宿主 SDK，避免重复加载装饰器和事件注册表。 */
async function load_class(artifact: string, project: BlockProject, npm: NativeSnapshot | undefined, cache: () => string, signal: AbortSignal) {
  const dir = await mkdtemp(path.join(tmpdir(), "city-native-"));
  const release = () => rm(dir, { recursive: true, force: true });
  try {
    if (npm) await prepare_native(dir, cache(), native_manifest(project.files["package.json"]), signal, npm);
    signal.throwIfAborted();
    const exports: Record<string, string> = {};
    for (const [specifier, module_path] of Object.entries(native_modules)) {
      const name = specifier.slice("@downcity/city/".length);
      exports[`./${name}`] = `./${name}.mjs`;
      const url = new URL(`../../${module_path}.js`, import.meta.url);
      await writeFile(path.join(dir, `${name}.mjs`), `export * from ${JSON.stringify(url.href)};`);
    }
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "@downcity/city", type: "module", exports }));
    const entry = path.join(dir, "index.mjs");
    await writeFile(entry, artifact, { flag: "wx", mode: 0o400 });
    const loaded = await import(pathToFileURL(entry).href);
    if (!(loaded.default?.prototype instanceof Block)) throw new Error("native_block_required");
    if (!npm) await release();
    return { Definition: loaded.default, release: npm ? release : undefined };
  } catch (error) { await release(); throw error; }
}

/** 连接和外部调用等到生效指针持久化后才开放；已批准模块自身的初始化归业务负责。 */
export async function load_native(project: BlockProject, artifact: string, version: string, network: NetworkPort,
  check: () => void, lifetime: AbortSignal, npm: NativeSnapshot | undefined, cache: () => string) {
  if (project.execution !== "native" || project_version(project, artifact, npm) !== version) throw new Error("native_approval_mismatch");

  const get: BlockGet = (url, query, signal) => network.get({ url }, project.name, version, query, AbortSignal.any([signal, lifetime]));
  let activate = () => {};
  function open(url: string, frame: BlockJsonObject | null, receive: (raw: unknown) => Promise<void> | void, signal: AbortSignal) {
    const abort = AbortSignal.any([signal, lifetime]);
    activate = () => {
      void listen_socket(abort, () => network.connect({ url }, project.name, version, abort), async () => ({
        frame, capture: () => async message => { check(); await receive(message); },
      }));
    };
  }
  const { Definition, release } = await load_class(artifact, project, npm, cache, lifetime);
  try {
    lifetime.throwIfAborted();
    const inferred = Object.hasOwn(Definition, "metadata");
    const block: BlockDefinition = inferred ? new Definition(get, open, version, check, release) : new Definition();
    if (!(block instanceof Block)) throw new Error("native_block_required");
    if (!inferred) {
      installation_checks.set(block, check);
      if (release) {
        const dispose = (block as BlockDefinition).dispose;
        const close: BlockDefinition["dispose"] = async context => {
          try { await dispose?.call(block, context); } finally { await release(); }
        };
        Object.defineProperty(block, "dispose", { value: close });
      }
    }
    if (block.name !== project.name) throw new Error("native_name_mismatch");
    Object.defineProperty(block, "version", { value: version, enumerable: true });
    return { block, activate: () => activate(), release };
  } catch (error) { await release?.(); throw error; }
}
