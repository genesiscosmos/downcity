/**
 * 单文件订阅编译：只静态读取 subscribe 声明，从不在宿主执行用户源码。
 * 事件选择、读取范围、模型指令均由已审批源码确定，动态输入只能作为数据。
 */
import ts from "typescript";
import { z } from "zod";
import { dependency, project_id } from "../block/projects/BlockProject.js";
import { action_directory, type ActionDirectory } from "../block/authoring/ActionDirectory.js";
import { action_type } from "../block/authoring/BlockDeclarations.js";
import { schema_type } from "../application/SchemaType.js";
import type { BlockDefinition, BlockJsonValue } from "../block/index.js";

export const subscription_source = z.string().min(1).max(16384);
const text = z.string().trim().min(1).max(512);

function literal(node: ts.Expression): string {
  if (!ts.isStringLiteralLike(node)) throw new Error("subscription_static_text_required");
  return node.text;
}

/** 名称和监听输入只允许静态属性，拒绝覆盖、展开和 getter。 */
function properties(node: ts.Expression) {
  if (!ts.isObjectLiteralExpression(node)) throw new Error("subscription_object_required");
  const fields = new Map<string, ts.ObjectLiteralElementLike>();
  for (const field of node.properties) {
    if (!field.name || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) throw new Error("subscription_static_key_required");
    const key = field.name.text;
    if (fields.has(key) || key === "__proto__") throw new Error("subscription_invalid_key");
    fields.set(key, field);
  }
  return fields;
}

function value(field: ts.ObjectLiteralElementLike | undefined) {
  if (!field || !ts.isPropertyAssignment(field)) throw new Error("subscription_static_value_required");
  return field.initializer;
}

function json(node: ts.Expression): BlockJsonValue {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isNumericLiteral(node)) return z.number().parse(Number(node.text));
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return z.number().parse(-Number(node.operand.text));
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(json);
  return Object.fromEntries([...properties(node)].map(([key, field]) => [key, json(value(field))]));
}

function path_of(expr: ts.Expression): string[] {
  if (ts.isIdentifier(expr)) return [expr.text];
  if (ts.isPropertyAccessExpression(expr) && !expr.questionDotToken) return [...path_of(expr.expression), expr.name.text];
  return [];
}

/** on: messenger.events.received({...}) 编译成现有 City 订阅来源，永远不运行 on 表达式。 */
function event_source(node: ts.Expression) {
  if (!ts.isCallExpression(node) || node.arguments.length > 1 || node.questionDotToken) throw new Error("subscription_event_required");
  const [block, events, action, extra] = path_of(node.expression);
  if (events !== "events" || extra) throw new Error("subscription_event_required");
  dependency.parse({ block, action });
  const input = node.arguments.length ? Object.fromEntries([...properties(node.arguments[0]!)].map(([key, field]) => [key, json(value(field))])) : {};
  if (Object.hasOwn(input, "watch")) throw new Error("subscription_reserved_watch");
  return { ...input, watch: `${block}.${action}` };
}

/** 每个源码路径与其实际读取目标一并保存，不持久化实例或可执行代码。 */
export const subscription_bindings = z.array(dependency.extend({ path: dependency.shape.action })).max(8);

/** 安装和预览使用当前目录。优先保留完整 ID，包括显式写出的重复前缀。 */
function resolve_path(block: string, path: string, names: string[]): string {
  if (names.includes(path)) return path;
  let node: ActionDirectory | string | undefined = action_directory(block, names);
  for (const part of path.split(".")) {
    if (!node || typeof node === "string") return path;
    node = node.get(part);
  }
  return typeof node === "string" ? node : path;
}

/** 只从必填的固定字面量读取版本，保留任意其他业务筛选条件。 */
function bind_event(input: ReturnType<typeof event_source>, event?: import("../block/index.js").BlockWatch) {
  const properties = event?.input.properties;
  const field = properties && typeof properties === "object" && !Array.isArray(properties) ? properties.version : undefined;
  const version = field && typeof field === "object" && !Array.isArray(field) ? field.const : undefined;
  // 只有事件自身要求固定版本时才补齐。显式版本仍须与来源一致，普通事件不增加新参数。
  const pinned = typeof version === "string" && Array.isArray(event?.input.required) && event.input.required.includes("version");
  if (pinned && "version" in input && input.version !== version) throw new Error("hook_watch_input_invalid");
  return pinned ? { ...input, version } : input;
}

/** 无目录时只按源码解析，兼容未保存绑定的订阅，也供纯静态检查使用。 */
export function subscription_module(source: string, targets?: ((block: string) => BlockDefinition | null) | z.infer<typeof subscription_bindings>) {
  const file = ts.createSourceFile("subscription.ts", subscription_source.parse(source), ts.ScriptTarget.ES2022, true);
  const statement = file.statements[0];
  if (file.statements.length !== 1 || !statement || !ts.isExportAssignment(statement) || statement.isExportEquals
      || !ts.isCallExpression(statement.expression) || !ts.isIdentifier(statement.expression.expression)
      || statement.expression.expression.text !== "subscribe" || statement.expression.questionDotToken || statement.expression.arguments.length !== 1
      || (file as ts.SourceFile & { /** TS 解析器生成的语法诊断。 */ parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) {
    throw new Error("subscription_default_export_required");
  }
  const fields = properties(statement.expression.arguments[0]!);
  const name = project_id.parse(literal(value(fields.get("name"))));
  const description = text.parse(literal(value(fields.get("description"))));
  const declared_on = event_source(value(fields.get("on")));
  const lookup = typeof targets === "function" ? targets : undefined;
  const [owner, event_name] = declared_on.watch.split(".");
  const event = lookup?.(owner!)?.events?.[event_name!];
  const on = bind_event(declared_on, event);
  const execute = fields.get("execute");
  if (fields.size !== 4 || !execute || !ts.isMethodDeclaration(execute) || !execute.body || execute.asteriskToken
      || execute.parameters.length !== 1 || execute.modifiers?.some(mod => mod.kind !== ts.SyntaxKind.AsyncKeyword)) {
    throw new Error("subscription_execute_method_required");
  }
  const reads = new Map<string, z.infer<typeof dependency>>();
  const instructions = new Set<string>();
  function inspect(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const path = path_of(node.expression);
      if (path[0] === "city" && path[1] === "blocks") {
        if (path.length < 4) throw new Error("subscription_static_read_required");
        const item = dependency.parse({ block: path[2], action: path.slice(3).join(".") });
        reads.set(`${item.block}.${item.action}`, item);
      }
      if (path.join(".") === "agent.run") {
        const args = node.arguments[0];
        if (!args || node.arguments.length !== 1) throw new Error("subscription_instruction_required");
        const options = properties(args);
        if ([...options.keys()].some(key => key !== "instruction" && key !== "data")) throw new Error("subscription_run_invalid");
        instructions.add(z.string().min(1).max(4096).refine(s => !!s.trim()).parse(literal(value(options.get("instruction")))));
      }
    }
    ts.forEachChild(node, inspect);
  }
  inspect(execute);
  if (reads.size > 8 || instructions.size > 1) throw new Error("subscription_scope_exceeded");
  // 同一属性不能同时是函数和分组。预览即报错，不受两次读取的先后顺序影响。
  for (const key of reads.keys()) {
    if ([...reads.keys()].some(other => other.startsWith(`${key}.`))) throw new Error("subscription_read_path_conflict");
  }
  const instruction = [...instructions][0];
  // 旧绑定按源码路径匹配，缺失、重复或跨目标替换均拒绝，不能退回新目录猜测。
  if (Array.isArray(targets) && targets.length !== reads.size) throw new Error("subscription_binding_mismatch");
  const bindings = [...reads.values()].map(({ block, action: path }) => {
    let action = path;
    if (typeof targets === "function") action = resolve_path(block, path, Object.keys(targets(block)?.actions ?? {}));
    else if (targets) {
      const saved = targets.find(item => item.block === block && item.path === path);
      if (!saved || (saved.action !== path && saved.action !== `${block}.${path}`)) throw new Error("subscription_binding_mismatch");
      action = saved.action;
    }
    return { block, path, action: dependency.shape.action.parse(action) };
  });
  const ports: string[] = [];
  const groups = new Set<string>();
  for (const { block, action, path } of bindings) {
    let target = "blocks";
    const parts = [block, ...path.split(".")];
    for (const part of parts.slice(0, -1)) {
      target += `[${JSON.stringify(part)}]`;
      if (groups.has(target)) continue;
      groups.add(target);
      ports.push(`${target} = Object.create(null);`);
    }
    const leaf = `${target}[${JSON.stringify(parts.at(-1))}]`;
    ports.push(`${leaf} = (payload: any = {}) => read({block:${JSON.stringify(block)}, action:${JSON.stringify(action)}, payload});`);
  }
  // 只为源码实际读取的路径生成上下文类型；执行阶段无需再次查询目标目录。
  const types = lookup ? bindings.map(({ block, path, action }) => {
    const target = lookup(block)?.actions?.[action];
    let type = target ? action_type(target) : "(payload?: unknown) => Promise<unknown>";
    for (const key of [block, ...path.split(".")].reverse()) type = `{readonly ${JSON.stringify(key)}: ${type}}`;
    return type;
  }) : [];
  const signature = lookup ? `: { execute(ctx: {event: ${event ? schema_type(event.output) : "unknown"}; city: {blocks: ${types.join(" & ") || "{}"}}; agent: typeof agent}): unknown }` : "";
  // Worker 只返回 done/ask。最终交给模型的指令由宿主从模块取回，绝不信任脚本返回的指令。
  const code = `
    const blocks: any = Object.create(null);
    ${ports.join("\n")}
    let requested = false;
    let payload: any = null;
    const agent = { run: (request: any) => {
      if (requested || request.instruction !== ${JSON.stringify(instruction)}) throw new Error("subscription_invalid_handoff");
      requested = true;
      payload = request.data === undefined ? data.fields : request.data;
      return Promise.resolve();
    }};
    const subscriber${signature} = { ${execute.getText(file)} };
    const context = { event: data.fields, agent, city: { blocks } };
    const value = await subscriber.execute(context);
    return requested ? { kind: "ask", data: payload } : { kind: "done", value: value ?? null };`;
  return { name, description, declared_on, on, bindings, reads: bindings.map(({ block, action }) => ({ block, action })), code, instruction };
}
