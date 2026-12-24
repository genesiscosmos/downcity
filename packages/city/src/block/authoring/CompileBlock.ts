/** Block 静态编译。仅接受固定 SDK 入口与单个类；编译期不求值、不加载工程依赖。 */
import { service_signature } from "./ServiceSignature.js";
import ts from "typescript";
import path from "node:path";
import { literal } from "../projects/ProjectViews.js";
import { z } from "zod";
import { endpoint } from "../projects/ProjectNetwork.js";
import { shape_reader } from "./BlockShape.js";
import type { BlockMethod } from "./Signature.js";
import type { WorkerModuleManifest } from "../WorkerModule.js";

import type { BlockJsonObject } from "../index.js";
import type { BlockDefinition } from "../types/BlockRuntime.js";

/** 防止普通方法被宿主当成生命周期或能力入口；协议新增成员时要求重新核对。 */
const reserved = new Set<string>(["connect", "request", "then", "prototype", "constructor", ...Object.keys({
  name: true, title: true, description: true, title_locales: true, version: true,
  actions: true, events: true, initialize: true, dispose: true, availability: true,
  http: true, session_hooks: true, blocked_session_kinds: true, resolves: true,
  system: true, agent_resources: true, renderers: true, summarize: true,
} satisfies Record<keyof BlockDefinition, true>)]);

const sdk = `declare module "@downcity/city/block" {
  export class Event<T> { emit(fields: T, options?: { id: string }): Promise<void> }
  export function event(): (value: undefined, ctx: ClassFieldDecoratorContext) => void;
  export abstract class Block {
    protected connect(url: string, frame: Record<string, unknown> | null, message: (raw: unknown) => void | Promise<void>): void;
    protected readonly request: { get(): Promise<unknown> } }
  export function action(options?: {description?:string;http?:string;access?:"read"|"write"}): (fn:Function,ctx:ClassMethodDecoratorContext)=>void;
}`;
const options: ts.CompilerOptions = {
  strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  types: [], lib: ["lib.es2022.d.ts", "lib.decorators.d.ts"], skipLibCheck: true,
};

/** 仅允许 initialize 顶层的一次固定连接。实际网络参数完全来自此静态快照。 */
function socket_signature(cls: ts.ClassDeclaration) {
  let socket: {
    /** 已审查的固定地址。 */
    url: string;
    /** 每次握手后发送的固定 JSON。 */
    frame: BlockJsonObject | null;
  } | undefined;
  function visit(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node) && node.name.text === "connect" && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const call = node.parent;
      const statement = call.parent;
      const body = statement.parent;
      const method = body.parent;
      if (socket || !ts.isCallExpression(call) || call.expression !== node || call.arguments.length !== 3 ||
          !ts.isExpressionStatement(statement) || !ts.isBlock(body) || !ts.isMethodDeclaration(method) ||
          method.parent !== cls || method.name.getText() !== "initialize") throw new Error("block_socket_initialize_required");
      const [url, frame] = call.arguments;
      if (!url || !ts.isStringLiteral(url) || !frame) throw new Error("block_socket_literal_required");
      const target = endpoint("wss:").parse({ url: url.text });
      const initial = frame.kind === ts.SyntaxKind.NullKeyword ? null : z.record(z.string(), z.json()).parse(literal(frame));
      if (Buffer.byteLength(JSON.stringify(initial)) > 4096) throw new Error("block_socket_frame_limit");
      socket = { url: target.url, frame: initial };
    }
    ts.forEachChild(node, visit);
  }
  visit(cls);
  return socket;
}

/** 限定编译器可读取的文件：源码、内置声明及 TypeScript 标准库。 */
function program_for(source: string) {
  const host = ts.createCompilerHost(options);
  const library = path.dirname(ts.getDefaultLibFilePath(options));
  const allowed = (file: string) => path.dirname(file) === library && /^lib\.[a-z0-9.]+\.d\.ts$/u.test(path.basename(file));
  const files = new Map([["/index.ts", source], ["/sdk.d.ts", sdk]]);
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

function action_options(method: ts.MethodDeclaration, decorator: ts.Decorator, file: ts.SourceFile) {
  const call = decorator.expression;
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== "action" || call.arguments.length > 1) {
    throw new Error("block_action_required");
  }
  const arg = call.arguments[0];
  let description: string | undefined;
  let access: "read" | "write" | undefined;
  let http: string | undefined;
  if (arg) {
    if (!ts.isObjectLiteralExpression(arg)) throw new Error("block_static_options_required");
    for (const field of arg.properties) {
      if (!ts.isPropertyAssignment(field) || !ts.isStringLiteral(field.initializer)) throw new Error("block_static_options_required");
      const key = field.name.getText(file);
      if (key === "description" && description === undefined) description = field.initializer.text.trim();
      else if (key === "access" && !access && (field.initializer.text === "read" || field.initializer.text === "write")) access = field.initializer.text;
      else if (key === "http" && !http) http = endpoint("https:").parse({ url: field.initializer.text }).url;
      else throw new Error("block_option_invalid");
    }
  }
  const doc = ts.getJSDocCommentsAndTags(method).find(ts.isJSDoc);
  description ??= (typeof doc?.comment === "string" && doc.comment.trim()) || method.name.getText(file);
  if (!description || description.length > 512) throw new Error(`block_description_invalid: ${method.name.getText(file)}`);
  return { description, access, ...(http ? { http } : {}) };
}

/** 对宿主构建和 Worker 预览使用同一份签名。 */
export function inspect_block(source: string, mode: "new" | "approved" = "new") {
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
  const checker = program.getTypeChecker();
  const service = service_signature(cls, checker, reserved);
  const methods: BlockMethod[] = [];
  for (const method of cls.members) {
    if (ts.isPropertyDeclaration(method) || (ts.isMethodDeclaration(method) && ts.isIdentifier(method.name)
      && ["initialize", "dispose"].includes(method.name.text))) continue;
    if (!ts.isMethodDeclaration(method) || !ts.isIdentifier(method.name) || !method.body || method.asteriskToken || method.typeParameters
      || method.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword) || reserved.has(method.name.text)) {
      throw new Error("block_stateless_methods_only");
    }
    const decorators = ts.getDecorators(method) ?? [];
    if (!decorators.length) continue;
    const name = method.name.text;
    if (decorators.length !== 1 || !/^[a-z][a-z0-9_]{0,47}$/u.test(name) || method.modifiers?.some(m => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) throw new Error(`block_public_action_required: ${name}`);
    const read = shape_reader(checker, file);
    const settings = action_options(method, decorators[0]!, file);
    const parameters = method.parameters.map(param => {
      if (!ts.isIdentifier(param.name) || !/^[a-z][a-z0-9_]{0,47}$/u.test(param.name.text) || ["this", "constructor", "prototype"].includes(param.name.text) || param.dotDotDotToken || param.initializer) throw new Error(`block_parameter_invalid: ${name}`);
      const optional = Boolean(param.questionToken);
      const shape = read(checker.getTypeAtLocation(param), `${name}.${param.name.text}`, optional);
      if (settings.http && typeof shape !== "string") throw new Error(`block_query_scalar_required: ${name}.${param.name.text}`);
      return { name: param.name.text, shape, optional };
    });
    const result = checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(method)!);
    // 仅恢复已批准快照时沿用历史默认值，新源码不再猜测常驻方法的访问性质。
    if (service.persistent && !settings.access && mode === "new")
      throw new Error(`block_access_required: ${name} requires @action({ access: "read" }) or explicit write access`);
    if (!service.persistent && settings.access === "write") throw new Error(`block_stateless_write_unsupported: ${name}`);
    methods.push({ name, ...settings, access: settings.access ?? "read", parameters, result: read(checker.getAwaitedType(result) ?? result, `${name}.result`) });
  }
  if (service.persistent && methods.some(method => method.http)) throw new Error("block_service_http_unsupported");
  if ((!methods.length && !service.events.length) || methods.length > 8) throw new Error("block_action_count_invalid");
  return { title: cls.name.text, methods, cls, file, types, ...service, socket: socket_signature(cls) };
}

/** 仅用于开发者构建可信源码，返回可写入 .mjs 的 ESM 文本，不执行它。 */
export function build_block(name: string, source: string): string {
  if (!/^(?!constructor$)[a-z][a-z0-9_-]{0,63}$/u.test(name)) throw new Error("block_name_invalid");
  const { title, methods, events, persistent, socket } = inspect_block(source);
  const metadata = JSON.stringify({ name, title, description: title, methods, events, persistent, socket });
  return ts.transpileModule(`${source}\nObject.defineProperty(${title}, "metadata", {value:${metadata}});`, { compilerOptions: options }).outputText;
}

/** 仅保留已检查的类型和类定义；隔离环境自行绑定 SDK。 */
export function guest_declaration({ cls, file, types }: ReturnType<typeof inspect_block>) {
  const local = ts.factory.updateClassDeclaration(cls, undefined, cls.name, undefined, cls.heritageClauses, cls.members);
  const printer = ts.createPrinter();
  return  [...types, local].map(node => printer.printNode(ts.EmitHint.Unspecified, node, file)).join("\n");
}

/** 仅将校验过的类声明放入隔离程序，基类只接收当前动作的请求端口，不提供宿主引用。 */
export function compile_block(source: string, mode: "new" | "approved" = "new"): WorkerModuleManifest {
  const plan = inspect_block(source, mode);
  const write = plan.methods.find(method => method.access === "write");
  if (write) throw new Error(`block_service_write_unsupported: ${write.name} requires a trusted host; Worker memory writes have no approval plan`);
  const { title, methods } = plan;
  const declaration = guest_declaration(plan);
  const calls = methods.map(method => {
    const args = method.parameters.map(({name: key}) => `input[${JSON.stringify(key)}]`).join(",");
    return `${method.name}: {execute: async ({input,context}: any) => ({success:true, data:await new ${title}(context.http).${method.name}(${args})})}`;
  });
  return { title, description: title,
    actions: methods.map(signature => ({name: signature.name, description: signature.description, access: signature.access, signature, ...(signature.http ? {http: {url: signature.http}} : {})})),
    ...(plan.persistent ? { service: { title, methods, events: plan.events, socket: plan.socket } } : {}),
    body: plan.persistent ? declaration : `const actions = (() => { class Block { constructor(protected readonly request: {get():Promise<unknown>}) {} } function action(options?:unknown){return (fn:Function, context:ClassMethodDecoratorContext):void => {}}\n${declaration}\nreturn {${calls.join(",")}}; })();`,
  };
}
