/**
 * 解析可移植 Power 工程的 TypeScript 模块声明。
 * 这里只读取 AST，不执行模块、调用 getter、解析依赖或加载 Node 模块。
 */
import { posix } from "node:path";
import ts from "typescript";

/** 一个静态可执行 Action 的目录信息。 */
export interface WorkerActionManifest {
  /** Action 的稳定名称。 */
  readonly name: string;
  /** Action 的展示说明。 */
  readonly description: string;
}

/** Worker 能够执行的模块快照。 */
export interface WorkerModuleManifest {
  /** Power 的可见标题。 */
  readonly title?: string;
  /** Power 的用途说明。 */
  readonly description?: string;
  /** 静态发现的 Action。 */
  readonly actions: readonly WorkerActionManifest[];
  /** 去除模块导出外壳、可交给 CompileCell 的代码。 */
  readonly body: string;
}

/** 只允许一个入口；旧工程不改写虚拟文件名，以保留相对导入和已审批摘要。 */
export function worker_entry(files: Readonly<Record<string, string>>): string {
  const current = Object.hasOwn(files, "index.ts");
  const legacy = Object.hasOwn(files, "src/power.ts");
  if (current === legacy) throw new Error("project_entry_invalid");
  return current ? "index.ts" : "src/power.ts";
}
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

/** 目录只接受静态字面量，不能通过 getter、展开、动态键或重复赋值替换审批字段。 */
function literal(value: ts.Expression): string {
  if ((ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) && value.text.trim()) return value.text;
  throw new Error("project_static_text_required");
}

/** 读取只读 Action 的有限字段。执行函数由 Worker 的 CompileCell 完成类型检查。 */
function action_manifest(property: ts.ObjectLiteralElementLike): WorkerActionManifest {
  if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
    || !ts.isObjectLiteralExpression(property.initializer)) throw new Error("project_action_static_object_required");
  const name = property.name.text;
  if (!/^(?!constructor$|prototype$)[a-z][a-z0-9_.-]{0,95}$/u.test(name)) throw new Error("project_action_name_invalid");
  const fields = new Set<string>();
  let description = "";
  for (const field of property.initializer.properties) {
    if (!field.name || !ts.isIdentifier(field.name) || fields.has(field.name.text)) throw new Error("project_action_field_invalid");
    const key = field.name.text;
    fields.add(key);
    if (key === "execute" && (ts.isMethodDeclaration(field) && field.body && !field.asteriskToken ||
      ts.isPropertyAssignment(field) && (ts.isArrowFunction(field.initializer) || ts.isFunctionExpression(field.initializer)))) continue;
    if (ts.isPropertyAssignment(field)) {
      if (key === "access" && literal(field.initializer) === "read") continue;
      if (key === "description") { description = literal(field.initializer); continue; }
    }
    throw new Error(`project_action_field_denied: ${name}.${key}`);
  }
  if (!description || !fields.has("access") || !fields.has("execute")) throw new Error(`project_action_incomplete: ${name}`);
  return { name, description };
}

/** 仅从工程内解析相对具名导入。每个辅助文件只导出函数，单独闭包保持局部名称。 */
export function compile_worker_module(files: Readonly<Record<string, string>>): WorkerModuleManifest {
  const entry = worker_entry(files);
  const modules = new Map<string, string>();
  const visiting = new Set<string>();
  const bodies: string[] = [];
  const metadata = new Map<string, string>();
  let actions: WorkerActionManifest[] = [];
  for (const path of Object.keys(files)) {
    if (!/^(?:index\.ts|README\.md|package\.json|src\/(?:[\w-]+\/)*[\w-]+\.ts)$/u.test(path)) throw new Error(`project_file_denied: ${path}`);
  }

  function load(path: string): string {
    if (modules.has(path)) return modules.get(path)!;
    if (visiting.has(path)) throw new Error(`project_import_cycle: ${path}`);
    if (!Object.hasOwn(files, path) || (path !== entry && !path.startsWith("src/"))) throw new Error(`project_file_missing: ${path}`);
    visiting.add(path);
    const file = ts.createSourceFile(path, files[path]!, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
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
    const result = path === entry ? "actions" : `{ ${exported.join(", ")} }`;
    bodies.push(`const ${path === entry ? "actions" : id} = (() => {\n${lines.join("\n")}\nreturn ${result};\n})();`);
    visiting.delete(path);
    modules.set(path, id);
    return id;
  }
  load(entry);
  if (!actions.length || Object.keys(files).some(key => key.endsWith(".ts") && !modules.has(key))) throw new Error("project_incomplete_module");
  return { ...Object.fromEntries(metadata), actions, body: bodies.join("\n") };
}
