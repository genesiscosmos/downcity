/**
 * 单文件 Block 的受控 TypeScript 环境。宿主构建和 Worker 均使用此入口，
 * 只解析内置 SDK 和标准库；完成类型检查及导入限制检查后才交出类节点。
 */
import ts from "typescript";
import path from "node:path";
import { block_source_sdk } from "./BlockSourceSDK.js";

const options: ts.CompilerOptions = {
  strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  types: [], lib: ["lib.es2022.d.ts", "lib.decorators.d.ts"], skipLibCheck: true,
};

/** 限定编译器可读取的文件：源码、内置声明及 TypeScript 标准库。 */
function program_for(source: string) {
  const host = ts.createCompilerHost(options);
  const library = path.dirname(ts.getDefaultLibFilePath(options));
  const allowed = (file: string) => path.dirname(file) === library && /^lib\.[a-z0-9.]+\.d\.ts$/u.test(path.basename(file));
  const files = new Map([["/index.ts", source], ["/sdk.d.ts", block_source_sdk]]);
  host.directoryExists = () => false;
  host.fileExists = file => files.has(file) || (allowed(file) && ts.sys.fileExists(file));
  host.readFile = file => files.get(file) ?? (allowed(file) ? ts.sys.readFile(file) : undefined);
  host.getSourceFile = (file, target) => {
    const text = host.readFile(file);
    return text === undefined ? undefined : ts.createSourceFile(file, text, target, true);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  const diagnostic = ts.getPreEmitDiagnostics(program)[0];
  if (diagnostic) {
    const pos = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    throw new Error(`block_typecheck: index.ts:${(pos?.line ?? 0) + 1}:${(pos?.character ?? 0) + 1} TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  }
  return program;
}

/** 保留已检查的局部类型供隔离环境打印，不向接口分析器传递文件系统。 */
export function single_file_program(source: string) {
  if (Buffer.byteLength(source) > 65536 || /@ts-(?:ignore|nocheck|expect-error)|^\s*\/\/\/\s*</mu.test(source)) throw new Error("block_source_invalid");
  const program = program_for(source);
  const file = program.getSourceFile("/index.ts")!;
  const entry = file.statements[0];
  const cls = file.statements.at(-1);
  const types = file.statements.slice(1, -1);
  for (const node of types) {
    if (!(ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) || node.modifiers?.length || node.typeParameters) {
      throw new Error("block_local_types_only");
    }
  }
  const bindings = entry && ts.isImportDeclaration(entry) && entry.importClause?.namedBindings;
  if (!entry || !ts.isImportDeclaration(entry) || !ts.isStringLiteral(entry.moduleSpecifier) || entry.moduleSpecifier.text !== "@downcity/city/block"
    || entry.importClause?.name || !bindings || !ts.isNamedImports(bindings) || bindings.elements.some(item => item.propertyName)
    || !["Block,action", "Block,Event,event", "Block,Event,action,event"].includes(bindings.elements.map(item => item.name.text).sort().join())
    || !cls || !ts.isClassDeclaration(cls) || !cls.name || cls.name.text === "Object" || cls.modifiers?.some(m => m.kind === ts.SyntaxKind.AbstractKeyword) || cls.typeParameters || ts.getDecorators(cls)?.length
    || !cls.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) || cls.heritageClauses?.length !== 1
    || cls.heritageClauses[0]?.token !== ts.SyntaxKind.ExtendsKeyword || cls.heritageClauses[0].types[0]?.expression.getText(file) !== "Block") {
    throw new Error("block_entry_required: import { Block, action } and export default class ... extends Block");
  }
  const check_node = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.ImportKeyword || ts.isImportTypeNode(node) || ts.isMetaProperty(node)) throw new Error("block_import_denied");
    ts.forEachChild(node, check_node);
  };
  types.forEach(check_node);
  check_node(cls);
  return { cls, types, checker: program.getTypeChecker(), options: program.getCompilerOptions() };
}
