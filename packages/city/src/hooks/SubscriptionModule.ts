/**
 * 单文件订阅编译：只静态读取 subscribe 声明，从不在宿主执行用户源码。
 * 事件选择、读取范围、模型指令均由已审批源码确定，动态输入只能作为数据。
 */
import ts from "typescript";
import { z } from "zod";
import { dependency, project_id } from "../block/projects/BlockProject.js";
import type { BlockJsonValue } from "../block/index.js";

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

export function subscription_module(source: string) {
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
  const on = event_source(value(fields.get("on")));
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
        if (path.length !== 4) throw new Error("subscription_static_read_required");
        const item = dependency.parse({ block: path[2], action: path[3] });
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
  const instruction = [...instructions][0];
  const ports = [...reads.values()].map(({ block, action }) =>
    `blocks[${JSON.stringify(block)}] ??= Object.create(null); blocks[${JSON.stringify(block)}][${JSON.stringify(action)}] = (payload: any = {}) => read({block:${JSON.stringify(block)}, action:${JSON.stringify(action)}, payload});`);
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
    const subscriber = { ${execute.getText(file)} };
    const context = { event: data.fields, agent, city: { blocks } };
    const value = await subscriber.execute(context);
    return requested ? { kind: "ask", data: payload } : { kind: "done", value: value ?? null };`;
  return { name, description, on, reads: [...reads.values()], code, instruction };
}
