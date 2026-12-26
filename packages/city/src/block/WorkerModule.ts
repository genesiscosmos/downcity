/**
 * 解析可移植 Block 工程的 TypeScript 模块声明。
 * 这里只读取 AST，不执行模块、调用 getter、解析依赖或加载 Node 模块。
 */
import { posix } from "node:path";
import { endpoint, type ProjectEndpoint } from "./projects/ProjectNetwork.js";
import { parse_streams, type Streams } from "./projects/ProjectStreams.js";
import { event_declarations } from "./projects/ProjectEvents.js";
import { literal as static_object, parse_views, type ProjectViews } from "./projects/ProjectViews.js";
import type { BlockMethod } from "./authoring/Signature.js";
import { compile_worker_class } from "./authoring/CompileBlock.js";
import ts from "typescript";
import { field_map, type FieldMap } from "./projects/ProjectResources.js";

/** 一个静态可执行 Action 的目录信息。 */
export interface WorkerActionManifest {
  /** 单文件 Block 由编译器提取的有序签名，独立于记录工程的字段表。 */
  readonly signature?: BlockMethod;
  /** Action 的稳定名称。 */
  readonly name: string;
  /** 可选的固定 GET 地址和宿主凭据别名。 */
  readonly http?: ProjectEndpoint;
  /** 真实写入只能在宿主确认后提交。 */
  readonly access: "read" | "write";
  /** 本动作可用的记录操作或已声明的宿主读取。 */
  readonly uses?: readonly string[];
  /** 由宿主在执行前严格校验的输入字段。 */
  readonly input?: FieldMap;
  /** 可选的平面返回值校验契约。 */
  readonly output?: FieldMap;
  /** Action 的展示说明。 */
  readonly description: string;
}

/** Worker 能够执行的模块快照。 */
export interface WorkerModuleManifest {
  /** 常驻类的静态接口；此时 body 只包含已检查的类声明。 */
  readonly service?: Pick<ReturnType<typeof import("./authoring/InspectBlock.js").inspect_block>, "title" | "methods" | "events" | "socket">;
  /** Block 的可见标题。 */
  readonly title?: string;
  /** Block 的用途说明。 */
  readonly description?: string;
  /** 由 Desktop 渲染的静态页面，不拼入 Worker 执行代码。 */
  readonly views?: ProjectViews;
  /** 已静态核对的记录写入事件，不能在 Worker 中启动外部连接。 */
  readonly events?: ReturnType<typeof event_declarations.parse>;
  /** 按事件名称索引的只读 WebSocket 声明。 */
  readonly streams?: Streams;
  /** 静态发现的 Action。 */
  readonly actions: readonly WorkerActionManifest[];
  /** 去除模块导出外壳、可交给 CompileCell 的代码。 */
  readonly body: string;
}

/** 只允许一个入口；旧工程不改写虚拟文件名，以保留相对导入和已审批摘要。 */
export function worker_entry(files: Readonly<Record<string, string>>): string {
  const current = Object.hasOwn(files, "index.ts");
  const legacy = Object.hasOwn(files, "src/block.ts");
  if (current === legacy) throw new Error("project_entry_invalid");
  return current ? "index.ts" : "src/block.ts";
}
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

/** 目录只接受静态字面量，不能通过 getter、展开、动态键或重复赋值替换审批字段。 */
function literal(value: ts.Expression): string {
  if ((ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) && value.text.trim()) return value.text;
  throw new Error("project_static_text_required");
}

/** 读取Action 的有限字段。执行函数由 Worker 的 CompileCell 完成类型检查。 */
function action_manifest(property: ts.ObjectLiteralElementLike): WorkerActionManifest {
  if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
    || !ts.isObjectLiteralExpression(property.initializer)) throw new Error("project_action_static_object_required");
  const name = property.name.text;
  if (!/^(?!constructor$|prototype$)[a-z][a-z0-9_.-]{0,95}$/u.test(name)) throw new Error("project_action_name_invalid");
  const fields = new Set<string>();
  let description = "";
  let access: "read" | "write" = "read";
  const declarations: { http?: ProjectEndpoint; input?: FieldMap; output?: FieldMap; uses?: string[] } = {};
  for (const field of property.initializer.properties) {
    if (!field.name || !ts.isIdentifier(field.name) || fields.has(field.name.text)) throw new Error("project_action_field_invalid");
    const key = field.name.text;
    fields.add(key);
    if (key === "execute" && (ts.isMethodDeclaration(field) && field.body && !field.asteriskToken ||
      ts.isPropertyAssignment(field) && (ts.isArrowFunction(field.initializer) || ts.isFunctionExpression(field.initializer)))) continue;
    if (ts.isPropertyAssignment(field)) {
      const value = field.initializer;
      if (key === "http") {
        declarations.http = endpoint("https:").parse(static_object(value));
        continue;
      }
      if (key === "access") {
        const mode = literal(value);
        if (mode === "read" || mode === "write") { access = mode; continue; }
      }
      if (key === "uses" && ts.isArrayLiteralExpression(value)) {
        declarations.uses = value.elements.map(literal);
        continue;
      }
      if ((key === "input" || key === "output") && ts.isObjectLiteralExpression(value)) {
        const pairs = value.properties.map(item => {
          if (!ts.isPropertyAssignment(item) || !ts.isIdentifier(item.name)) throw new Error("project_invalid_schema");
          return [item.name.text, literal(item.initializer)] as const;
        });
        const shape = Object.fromEntries(pairs);
        if (Object.keys(shape).length !== pairs.length) throw new Error("project_duplicate_field");
        declarations[key] = field_map.parse(shape);
        continue;
      }
      if (key === "description") { description = literal(field.initializer); continue; }
    }
    throw new Error(`project_action_field_denied: ${name}.${key}`);
  }
  if (!description || !fields.has("access") || !fields.has("execute")) throw new Error(`project_action_incomplete: ${name}`);
  if (access === "write" && !declarations.uses?.some(use => use.endsWith(".put"))) throw new Error("project_action_field_denied: write");
  if (declarations.http && (access !== "read" || !declarations.input)) throw new Error("project_http_input_required");
  return { name, description, access, ...declarations };
}

/** 仅从工程内解析相对具名导入。每个辅助文件只导出函数，单独闭包保持局部名称。 */
export function compile_worker_module(files: Readonly<Record<string, string>>, mode: "new" | "approved" = "new"): WorkerModuleManifest {
  const entry = worker_entry(files);
  const main = ts.createSourceFile(entry, files[entry]!, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  if (main.statements.some(node => ts.isClassDeclaration(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword))) {
    if (entry !== "index.ts" || Object.keys(files).length !== 1) throw new Error("block_single_file_required");
    return compile_worker_class(main.text, mode);
  }
  const modules = new Map<string, string>();
  const visiting = new Set<string>();
  const bodies: string[] = [];
  const metadata = new Map<string, string>();
  let views: ProjectViews | undefined;
  let streams: Streams | undefined;
  let events: WorkerModuleManifest["events"];
  let actions: WorkerActionManifest[] = [];
  for (const path of Object.keys(files)) {
    if (!/^(?:index\.ts|README\.md|package\.json|src\/(?:[\w-]+\/)*[\w-]+\.ts)$/u.test(path)) throw new Error(`project_file_denied: ${path}`);
  }

  function load(path: string): string {
    if (modules.has(path)) return modules.get(path)!;
    if (visiting.has(path)) throw new Error(`project_import_cycle: ${path}`);
    if (!Object.hasOwn(files, path) || (path !== entry && !path.startsWith("src/"))) throw new Error(`project_file_missing: ${path}`);
    visiting.add(path);
    const file = path === entry ? main : ts.createSourceFile(path, files[path]!, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const errors = ts.transpileModule(files[path]!, { fileName: path, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).diagnostics;
    if (errors?.length || file.referencedFiles.length || file.typeReferenceDirectives.length || file.libReferenceDirectives.length) {
      throw new Error(`project_invalid_module: ${path}`);
    }
    const lines: string[] = [];
    const exported: string[] = [];
    for (const node of file.statements) {
      if (ts.isImportDeclaration(node)) {
        const spec = literal(node.moduleSpecifier);
        const bindings = node.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings) || node.importClause?.name || node.attributes
          || !/^\.{1,2}\//u.test(spec)) throw new Error(`project_import_denied: ${spec}`);
        const target = posix.join(posix.dirname(path), spec.replace(/\.(js|ts)$/u, "") + ".ts");
        const id = load(target);
        const names = bindings.elements.map(item => {
          if (item.isTypeOnly || item.propertyName && !ts.isIdentifier(item.propertyName)) throw new Error("project_import_denied");
          return item.propertyName ? `${item.propertyName.text}: ${item.name.text}` : item.name.text;
        });
        lines.push(`const { ${names.join(", ")} } = ${id};`);
        continue;
      }
      const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
      const exposed = modifiers?.some(item => item.kind === ts.SyntaxKind.ExportKeyword);
      if (modifiers?.some(item => item.kind !== ts.SyntaxKind.ExportKeyword && item.kind !== ts.SyntaxKind.AsyncKeyword)) {
        throw new Error("project_modifier_denied");
      }
      if (ts.isFunctionDeclaration(node) && node.name && node.body && (!exposed || path !== entry)) {
        if (exposed) exported.push(node.name.text);
        const fn = ts.factory.updateFunctionDeclaration(node, modifiers?.filter(item => item.kind !== ts.SyntaxKind.ExportKeyword),
          node.asteriskToken, node.name, node.typeParameters, node.parameters, node.type, node.body);
        lines.push(printer.printNode(ts.EmitHint.Unspecified, fn, file));
        continue;
      }
      if (!exposed || !ts.isVariableStatement(node) || !(node.declarationList.flags & ts.NodeFlags.Const)
        || node.declarationList.declarations.length !== 1) throw new Error(`project_top_level_denied: ${path}`);
      const declaration = node.declarationList.declarations[0]!;
      const value = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !value) throw new Error("project_invalid_export");
      const name = declaration.name.text;
      if (path !== entry) {
        if (!ts.isArrowFunction(value) && !ts.isFunctionExpression(value)) throw new Error(`project_helper_function_required: ${name}`);
        exported.push(name);
      } else if (name === "events" && !events) {
        const parsed = parse_streams(value);
        events = event_declarations.parse(parsed.records);
        streams = parsed.streams;
        if (!Object.keys(streams).length) continue;
      } else if (name === "views" && !views) {
        views = parse_views(value);
        continue;
      } else if (name === "actions" && !actions.length && ts.isObjectLiteralExpression(value)) {
        actions = value.properties.map(action_manifest);
        if (!actions.length || actions.length > 8 || new Set(actions.map(item => item.name)).size !== actions.length) {
          throw new Error("project_action_count_invalid");
        }
      } else if ((name === "title" || name === "description") && !metadata.has(name)) metadata.set(name, literal(value));
      else throw new Error(`project_export_denied: ${name}`);
      lines.push(`const ${name} = ${printer.printNode(ts.EmitHint.Expression, value, file)};`);
    }
    const id = `__project_${modules.size}`;
    const entry_result = streams && Object.keys(streams).length
      ? (actions.length ? "{ actions, events }" : "events") : "actions";
    const result = path === entry ? entry_result : `{ ${exported.join(", ")} }`;
    bodies.push(`const ${path === entry ? result : id} = (() => {\n${lines.join("\n")}\nreturn ${result};\n})();`);
    visiting.delete(path);
    modules.set(path, id);
    return id;
  }
  load(entry);
  if ((!actions.length && !Object.keys(streams ?? {}).length) || Object.keys(files).some(key => key.endsWith(".ts") && !modules.has(key))) throw new Error("project_incomplete_module");
  if (actions.some(action => streams && Object.hasOwn(streams, action.name))) throw new Error("project_event_action_invalid");
  for (const [name, event] of Object.entries(events ?? {})) {
    if (actions.some(item => item.name === name) || !actions.some(item => item.name === event.action && item.access === "write")) {
      throw new Error(`project_event_action_invalid: ${name}`);
    }
  }
  return { ...Object.fromEntries(metadata), ...(events && Object.keys(events).length ? { events } : {}), ...(streams && Object.keys(streams).length ? { streams } : {}), ...(views ? { views } : {}), actions, body: bodies.join("\n") };
}
