/**
 * 可信 Package 的 Node 构建入口。TypeScript 检查开发者指定的工程，esbuild 合并本地模块。
 * 构建不执行源码，不向 Agent 工程提供宿主文件解析能力。
 */
import { realpath } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import ts from "typescript";
import { host_source, validate_block_name } from "./CompileBlock.js";
import { explicit_contract } from "./ExplicitContract.js";
import { native_modules } from "./NativeModules.js";
import { inspect_block } from "./InspectBlock.js";

/** 可信源码编译参数。 */
export interface BlockPackageInput {
  /** City 注册使用的稳定名称，独立于类名和文件名。 */
  readonly name: string;
  /** 本地 .ts 或 .mts 入口；相对路径从调用方的工作目录解析。 */
  readonly entry: string;
  /** 附加环境声明包，如使用 Node 内置模块时传入 ["node"]。默认不注入环境包。 */
  readonly types?: readonly string[];
  /** block_declarations 生成的声明文件路径；相对路径按当前工作目录解析。 */
  readonly declarations?: string;
}

/** 与编辑器使用同一份公开 SDK 声明；只在隔离单文件环境中使用虚拟声明。 */
function package_program(entry: string, types: readonly string[], sdk?: string, declarations?: string) {
  const paths = sdk ? Object.fromEntries(Object.entries(native_modules).map(([name, target]) =>
    [name, [path.resolve(path.dirname(sdk), "..", `${target}.d.ts`)]],
  )) : {};
  const options: ts.CompilerOptions = {
    // 依赖声明中的三斜线 node 引用与宿主共享一份全局定义。
    ...(sdk && types[0] ? { typeRoots: [path.dirname(path.dirname(types[0]))] } : {}),
    ...(sdk ? { lib: ["lib.es2022.d.ts", "lib.decorators.d.ts"], paths } : {}),
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, noUncheckedSideEffectImports: true, types: [...types], allowImportingTsExtensions: true,
  };
  const host = ts.createCompilerHost(options, true);
  host.getCurrentDirectory = () => path.dirname(entry);
  if (sdk) {
    // 先独立解析宿主声明。依赖的 .d.ts 即使带有引用指令，也只能读取工程及这组已知声明。
    const trusted = ts.createCompilerHost(options);
    trusted.getCurrentDirectory = host.getCurrentDirectory;
    const allowed = new Set<string>();
    // pnpm 的声明入口会先探测链接路径，再从真实路径读取，两个身份都要记录。
    trusted.fileExists = filename => {
      if (!ts.sys.fileExists(filename)) return false;
      allowed.add(path.resolve(filename));
      return true;
    };
    const read = trusted.readFile;
    trusted.readFile = filename => {
      const text = read(filename);
      if (text !== undefined) allowed.add(path.resolve(filename));
      return text;
    };
    ts.createProgram(Object.values(paths).flat(), options, trusted);
    const root = path.dirname(entry) + path.sep;
    const accepts = (file: string) => path.resolve(file).startsWith(root) || allowed.has(path.resolve(file));
    host.readFile = file => accepts(file) ? read(file) : undefined;
    host.fileExists = file => accepts(file) && ts.sys.fileExists(file);
  }
  const roots = declarations ? [entry, path.resolve(declarations)] : [entry];
  const program = ts.createProgram(roots, options, host);
  const error = ts.getPreEmitDiagnostics(program)[0];
  if (error) throw new Error(`block_typecheck: ${ts.formatDiagnostic(error, host).trim()}`);
  return program;
}

/** 要求直接导入 SDK 符号，避免把同名业务函数误判为公开接口。 */
function entry_class(entry: ts.SourceFile, checker: ts.TypeChecker) {
  // 允许入口直接转出工程内的业务类。只接受静态命名导出，不解析工厂或依赖中的实现。
  let file = entry;
  let selected: ts.ClassDeclaration | undefined;
  for (const statement of entry.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)
      || !statement.moduleSpecifier.text.startsWith("./src/") || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
    const item = statement.exportClause.elements.find(element => element.name.text === "default");
    if (!item || item.isTypeOnly || statement.isTypeOnly) continue;
    const symbol = checker.getSymbolAtLocation(item.name);
    const target = symbol && checker.getAliasedSymbol(symbol).valueDeclaration;
    if (!target || !ts.isClassDeclaration(target) || target.getSourceFile().isDeclarationFile
      || !target.getSourceFile().fileName.startsWith(path.join(path.dirname(entry.fileName), "src") + path.sep))
      throw new Error("block_entry_required");
    selected = target;
    file = target.getSourceFile();
  }
  const bindings = new Set<string>();
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)
      || node.moduleSpecifier.text !== "@downcity/city/block" || node.importClause?.isTypeOnly) continue;
    const imports = node.importClause?.namedBindings;
    if (imports && ts.isNamedImports(imports)) {
      for (const item of imports.elements) if (!item.propertyName && !item.isTypeOnly) bindings.add(item.name.text);
    }
  }
  const cls = selected ?? file.statements.find(node => ts.isClassDeclaration(node)
    && node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.DefaultKeyword));
  if (!cls || !ts.isClassDeclaration(cls) || !cls.name || cls.name.text === "Object" || !bindings.has("Block")
    || cls.modifiers?.some(mod => mod.kind === ts.SyntaxKind.AbstractKeyword)
    || cls.heritageClauses?.[0]?.token !== ts.SyntaxKind.ExtendsKeyword
    || cls.heritageClauses[0].types[0]?.expression.getText(file) !== "Block") {
    throw new Error("block_entry_required: import Block and export default class ... extends Block");
  }
  for (const member of cls.members) {
    if (!ts.canHaveDecorators(member) || !ts.getDecorators(member)?.length) continue;
    const call = ts.getDecorators(member)![0]!.expression;
    const required = ts.isPropertyDeclaration(member) ? (cls.members.some(ts.isConstructorDeclaration) ? ["event"] : ["Event", "event"])
      : ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "hook" ? ["hook"] : ["action"];
    if (required.some(name => !bindings.has(name))) throw new Error(`block_sdk_import_required: ${required.join(", ")}`);
  }
  return cls;
}

/** 严格检查并返回单个 ESM 模块文本；外部依赖由使用产物的 Package 安装。 */
export async function compile_block(input: BlockPackageInput): Promise<string> {
  return (await compile_package(input)).esm;
}

/** 同一轮检查生成审批所见的接口与产物。临时工程的 SDK 固定解析到当前 City。 */
export async function compile_package(input: BlockPackageInput, sdk?: string) {
  const { name } = input;
  validate_block_name(name);
  // 先统一真实路径，让 TypeScript 与 esbuild 对临时目录符号链接使用同一文件身份。
  const entry = await realpath(path.resolve(input.entry));
  if (!/\.m?ts$/u.test(entry) || /\.d\.m?ts$/u.test(entry)) throw new Error("block_entry_invalid");
  const program = package_program(entry, input.types ?? [], sdk, input.declarations);
  const file = program.getSourceFile(entry)!;
  const cls = entry_class(file, program.getTypeChecker());
  const sources = new Set(program.getSourceFiles().filter(source => !program.isSourceFileDefaultLibrary(source)));
  const explicit = explicit_contract(cls, name);
  const inferred = explicit ? undefined : inspect_block(cls, program.getTypeChecker(), "native", sources);
  const plan = explicit ?? inferred!;
  const result = await build({
    absWorkingDir: path.dirname(entry), entryPoints: [entry],
    // 包含入口在内的本地模块必须来自同一份检查快照，避免再次读盘或混入同名旧 JS。
    plugins: [{
      name: "block-sources",
      setup(builder) {
        builder.onLoad({ filter: /.*/, namespace: "file" }, ({ path: filename }) => {
          const source = program.getSourceFile(filename);
          if (!source || source.isDeclarationFile) throw new Error(`block_source_unchecked: ${filename}`);
          const contents = source === cls.getSourceFile() && inferred ? host_source(name, source.text, inferred) : source.text;
          return { contents, loader: "ts", resolveDir: path.dirname(filename) };
        });
      },
    }],
    bundle: true, write: false, platform: "node", format: "esm", target: "es2022", packages: "external",
    tsconfigRaw: {}, logLevel: "silent",
  });
  return { esm: result.outputFiles[0]!.text, plan };
}
