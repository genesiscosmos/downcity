/** 只在构建阶段检查实例字段、事件声明和生命周期签名，不求值任何初始化表达式。 */
import ts from "typescript";
import type { BlockField } from "./Signature.js";
import { shape_reader } from "./BlockShape.js";

/** 单个即时事件的公开契约。 */
export interface EventSignature {
  /** 订阅入口名称，与装饰字段同名。 */
  readonly name: string;
  /** 从字段注释取得的业务说明。 */
  readonly description: string;
  /** 事件负载必须是具名字段组成的对象。 */
  readonly fields: readonly BlockField[];
}

/** 事件和动作遵循相同的字段来源限制，不能通过事件引入额外类型。 */
export function service_signature(
  cls: ts.ClassDeclaration, checker: ts.TypeChecker, reserved: ReadonlySet<string>, sources: ReadonlySet<ts.SourceFile>,
) {
  const events: EventSignature[] = [];
  let lifecycle = false;
  let fields = false;
  const file = cls.getSourceFile();
  for (const node of cls.members) {
    if (!ts.isPropertyDeclaration(node) && !ts.isMethodDeclaration(node)) continue;
    if (!ts.isIdentifier(node.name)) throw new Error("block_member_identifier_required");
    const name = node.name.text;
    const has = (kind: ts.SyntaxKind) => node.modifiers?.some(item => item.kind === kind);
    const decorators = ts.getDecorators(node) ?? [];
    if (ts.isMethodDeclaration(node)) {
      if (name !== "initialize" && name !== "dispose") continue;
      const result = checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(node)!);
      if (node.parameters.length || !node.body || node.typeParameters || node.asteriskToken || decorators.length
        || has(ts.SyntaxKind.StaticKeyword) || has(ts.SyntaxKind.PrivateKeyword) || has(ts.SyntaxKind.ProtectedKeyword)
        || checker.getAwaitedType(result)?.flags !== ts.TypeFlags.Void) throw new Error(`block_lifecycle_invalid: ${name}`);
      lifecycle = true;
      continue;
    }
    if (reserved.has(name) || name === "__proto__" || has(ts.SyntaxKind.StaticKeyword) || has(ts.SyntaxKind.AccessorKeyword)) {
      throw new Error(`block_field_denied: ${name}`);
    }
    if (!decorators.length) { fields = true; continue; }
    const call = decorators[0]!.expression;
    const init = node.initializer;
    if (decorators.length !== 1 || !ts.isCallExpression(call) || call.expression.getText(file) !== "event" || call.arguments.length
      || !has(ts.SyntaxKind.ReadonlyKeyword) || has(ts.SyntaxKind.PrivateKeyword) || has(ts.SyntaxKind.ProtectedKeyword)
      || !/^[a-z][a-z0-9_]{0,47}$/u.test(name) || !init || !ts.isNewExpression(init) || init.expression.getText(file) !== "Event"
      || init.arguments?.length || init.typeArguments?.length !== 1) throw new Error(`block_event_invalid: ${name}`);
    const shape = shape_reader(checker, sources)(checker.getTypeFromTypeNode(init.typeArguments[0]!), name);
    if (typeof shape === "string" || !("fields" in shape)) throw new Error(`block_event_object_required: ${name}`);
    const doc = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc);
    const description = (typeof doc?.comment === "string" && doc.comment.trim()) || name;
    if (description.length > 512 || events.length >= 8) throw new Error("block_event_limit");
    events.push({ name, description, fields: shape.fields });
  }
  if (fields && !events.length && !lifecycle) throw new Error("block_stateless_methods_only");
  return { events, persistent: lifecycle || events.length > 0 };
}
