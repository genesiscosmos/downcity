/**
 * 从已通过入口校验的 Block 类提取公开契约。只查询该类所属工程的类型，
 * 不加载文件、不生成代码，也不决定宿主或 Worker 的执行权限。
 */
import ts from "typescript";
import { SESSION_HOOK_POINTS as points } from "@downcity/type";
import { service_signature } from "./ServiceSignature.js";
import { literal } from "../projects/ProjectViews.js";
import { z } from "zod";
import { endpoint } from "../projects/ProjectNetwork.js";
import { shape_reader } from "./BlockShape.js";
import type { BlockMethod } from "./Signature.js";
import type { BlockJsonObject } from "../index.js";
import type { BlockDefinition } from "../types/BlockRuntime.js";

/** 新提交的类与隔离编译器使用同一入口判断，注释及字符串不改变执行模式。 */
export function has_default_class(main: ts.SourceFile) {
  return main.statements.some(node => ts.isClassDeclaration(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword));
}

/** 防止普通方法被宿主当成生命周期或能力入口；协议新增成员时要求重新核对。 */
const reserved = new Set<string>(["city", "connect", "request", "then", "prototype", "constructor", ...Object.keys({
  name: true, title: true, description: true, title_locales: true, version: true,
  actions: true, events: true, initialize: true, dispose: true, availability: true,
  http: true, session_hooks: true, blocked_session_kinds: true, resolves: true,
  system: true, agent_resources: true, renderers: true, summarize: true,
} satisfies Record<keyof BlockDefinition, true>)]);

/** 与 Hook.ts 使用同一检查点目录。审批只展示字面量，绝不执行装饰器或求值选项。 */
export function hook_signature(method: string, call: ts.CallExpression) {
  const [first, options] = call.arguments;
  const point = first && ts.isStringLiteral(first) && Object.values(points).find(value => value === first.text);
  if (!point || call.arguments.length !== (point === points.turn_committed ? 2 : 1))
    throw new Error(`block_hook_invalid: ${method}`);
  if (point !== points.turn_committed) return { method, point };
  const field = options && ts.isObjectLiteralExpression(options) && options.properties.length === 1 && options.properties[0];
  if (!field || !ts.isPropertyAssignment(field) || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))
    || field.name.text !== "handler_id" || !ts.isStringLiteral(field.initializer) || !field.initializer.text.trim())
    throw new Error(`block_hook_handler_required: ${method}`);
  return { method, point, handler_id: field.initializer.text.trim() };
}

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

/** 读取静态装饰器选项，以 JSDoc 或方法名补足描述。 */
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

/** 仅已批准快照可以沿用历史访问默认值；新建入口始终要求显式声明常驻动作权限。 */
export function inspect_block(
  cls: ts.ClassDeclaration,
  checker: ts.TypeChecker,
  target: "native" | {
    /** 仅恢复已批准的 Worker 时允许省略常驻 Action 的访问声明。 */
    worker: "new" | "approved";
  },
  sources: ReadonlySet<ts.SourceFile> = new Set([cls.getSourceFile()]),
) {
  if (!cls.name) throw new Error("block_entry_required: named class required");
  const file = cls.getSourceFile();
  const service = service_signature(cls, checker, reserved, sources);
  const methods: BlockMethod[] = [];
  const hooks: ReturnType<typeof hook_signature>[] = [];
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
    const call = decorators[0]!.expression;
    if (target === "native" && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "hook") {
      if (decorators.length !== 1) throw new Error(`block_hook_invalid: ${name}`);
      const hook = hook_signature(name, call);
      if (hook.handler_id && hooks.some(item => item.handler_id === hook.handler_id))
        throw new Error(`block_hook_duplicate_handler: ${hook.handler_id}`);
      hooks.push(hook);
      continue;
    }
    if (decorators.length !== 1 || !/^[a-z][a-z0-9_]{0,47}$/u.test(name) || method.modifiers?.some(m => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) throw new Error(`block_public_action_required: ${name}`);
    const read = shape_reader(checker, sources);
    const settings = action_options(method, decorators[0]!, file);
    const parameters = method.parameters.map(param => {
      if (!ts.isIdentifier(param.name) || !/^[a-z][a-z0-9_]{0,47}$/u.test(param.name.text) || ["this", "constructor", "prototype"].includes(param.name.text) || param.dotDotDotToken || param.initializer) throw new Error(`block_parameter_invalid: ${name}`);
      const optional = Boolean(param.questionToken);
      const shape = read(checker.getTypeAtLocation(param), `${name}.${param.name.text}`, optional);
      if (settings.http && typeof shape !== "string" && !("choices" in shape)) throw new Error(`block_query_scalar_required: ${name}.${param.name.text}`);
      return { name: param.name.text, shape, optional };
    });
    const result = checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(method)!);
    // 仅恢复已批准快照时沿用历史默认值，新源码不再猜测常驻方法的访问性质。
    if (service.persistent && !settings.access && (target === "native" || target.worker === "new"))
      throw new Error(`block_access_required: ${name} requires @action({ access: "read" }) or explicit write access`);
    if (target !== "native" && !service.persistent && settings.access === "write") throw new Error(`block_stateless_write_unsupported: ${name}`);
    methods.push({ name, ...settings, access: settings.access ?? "read", parameters, result: read(checker.getAwaitedType(result) ?? result, `${name}.result`) });
  }
  if (service.persistent && methods.some(method => method.http)) throw new Error("block_service_http_unsupported");
  if ((!methods.length && !service.events.length && !hooks.length) || (target !== "native" && methods.length > 8)) throw new Error("block_action_count_invalid");
  return { title: cls.name.text, methods, hooks, ...service, socket: socket_signature(cls) };
}
