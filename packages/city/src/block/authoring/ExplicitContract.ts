/** 显式契约的静态预览。只读公开装饰器和身份字面量，不求值 Schema、构造器或事件源。 */
import ts from "typescript";
import { hook_signature } from "./InspectBlock.js";

/** 拒绝动态或重复的策略字段；业务表达式只记录所在位置，不执行。 */
function fields(node: ts.Expression | undefined) {
  if (!node || !ts.isObjectLiteralExpression(node)) throw new Error("block_static_options_required");
  const values = new Map<string, ts.Expression>();
  for (const field of node.properties) {
    if (!ts.isPropertyAssignment(field) && !ts.isShorthandPropertyAssignment(field) && !ts.isMethodDeclaration(field))
      throw new Error("block_static_options_required");
    if (!ts.isIdentifier(field.name) && !ts.isStringLiteral(field.name)) throw new Error("block_static_options_required");
    const key = field.name.text;
    if (values.has(key)) throw new Error(`block_duplicate_option: ${key}`);
    values.set(key, ts.isPropertyAssignment(field) ? field.initializer : field.name);
  }
  return values;
}

function text(node?: ts.Expression) {
  if (!node || !ts.isStringLiteralLike(node)) throw new Error("block_static_string_required");
  return node.text;
}

/** 只接受无参入口，实例名称必须与本次申请安装的名称一致。 */
export function explicit_contract(cls: ts.ClassDeclaration, name: string) {
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  if (!ctor) return;
  const first = ctor.body?.statements[0];
  const call = first && ts.isExpressionStatement(first) && first.expression;
  if (ctor.parameters.length || !call || !ts.isCallExpression(call) || call.expression.kind !== ts.SyntaxKind.SuperKeyword)
    throw new Error("block_identity_required");
  if (text(fields(call.arguments[0]).get("name")) !== name) throw new Error("native_name_mismatch");
  const hooks: ReturnType<typeof hook_signature>[] = [];
  const events: { /** 实际业务事件源的公开名称。 */ name: string }[] = [];
  const methods: {
    /** City 对外展示的方法名。 */ name: string;
    /** 业务读写语义。 */ access: "read" | "write";
    /** 逐次审批或普通审批。 */ approval: boolean | "always";
    /** 仅只读且无需审批的方法可以允许后台调用。 */ background: boolean;
    /** Schema 在已批准的模块加载时才创建。 */ schema: "explicit";
  }[] = [];
  for (const member of cls.members) {
    if (!ts.canHaveDecorators(member)) continue;
    const decorators = ts.getDecorators(member);
    if (!decorators?.length) continue;
    const expr = decorators[0]!.expression;
    if (decorators.length !== 1 || !ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression)
      || !member.name || !ts.isIdentifier(member.name) || member.modifiers?.some(mod => mod.kind === ts.SyntaxKind.StaticKeyword))
      throw new Error("block_instance_method_required");
    const id = member.name.text;
    const kind = expr.expression.text;
    if (kind === "event" && ts.isPropertyDeclaration(member)) {
      events.push({ name: id });
    } else if (kind === "hook" && ts.isMethodDeclaration(member)) {
      const hook = hook_signature(id, expr);
      if (hook.handler_id && hooks.some(item => item.handler_id === hook.handler_id)) throw new Error("block_hook_duplicate_handler");
      hooks.push(hook);
    } else if (kind === "action" && ts.isMethodDeclaration(member)) {
      const options = fields(expr.arguments[0]);
      const key = options.has("name") ? text(options.get("name")) : id;
      if (!options.has("input_schema") || methods.some(item => item.name === key)) throw new Error(`block_method_conflict: ${key}`);
      const access = text(options.get("access"));
      if (access !== "read" && access !== "write") throw new Error(`block_access_required: ${key}`);
      const literal = (field: string) => {
        const node = options.get(field);
        if (!node || node.kind === ts.SyntaxKind.FalseKeyword) return false;
        if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
        throw new Error(`block_static_boolean_required: ${field}`);
      };
      const policy = options.get("approval");
      const approval = policy && ts.isStringLiteral(policy) && policy.text === "always" ? "always" : literal("approval");
      const background = literal("background");
      if (background && (access !== "read" || approval)) throw new Error(`block_background_invalid: ${key}`);
      methods.push({ name: key, access, approval, background, schema: "explicit" });
    } else throw new Error(`block_decorator_invalid: ${id}`);
  }
  if (!methods.length && !events.length && !hooks.length) throw new Error("block_action_count_invalid");
  return { methods, hooks, events, persistent: true, socket: undefined };
}
