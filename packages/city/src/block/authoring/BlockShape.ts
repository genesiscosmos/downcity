/** 将 TypeScript 签名展开为有限 JSON 契约。限制展开量，避免递归类型或重复引用无限放大。 */
import ts from "typescript";
import type { BlockField, BlockShape } from "./Signature.js";

/** 每个方法共用一次展开预算，路径随诊断一起返回。 */
export function shape_reader(checker: ts.TypeChecker, file: ts.SourceFile) {
  let remaining = 128;
  function read(type: ts.Type, path: string, optional = false, depth = 0): BlockShape {
    if (--remaining < 0 || depth > 8) throw new Error(`block_shape_limit: ${path}`);
    if (optional && type.isUnion() && type.types.some(item => item.flags & ts.TypeFlags.Undefined)) {
      if (type.types.some(item => item.flags & ts.TypeFlags.Null)) throw new Error(`block_type_invalid: ${path}`);
      type = checker.getNonNullableType(type);
    }
    if (type.flags === ts.TypeFlags.Number) return "number";
    if (type.flags === ts.TypeFlags.String) return "string";
    if (type.flags & ts.TypeFlags.Boolean) return "boolean";
    if (checker.isArrayType(type)) {
      return { items: read(checker.getIndexTypeOfType(type, ts.IndexKind.Number)!, `${path}[]`, false, depth + 1) };
    }
    const fields: BlockField[] = [];
    if (!(type.flags & ts.TypeFlags.Object) || type.isClass() || checker.isTupleType(type)
      || checker.getIndexInfosOfType(type).length || type.getCallSignatures().length || type.getConstructSignatures().length) {
      throw new Error(`block_type_invalid: ${path}`);
    }
    for (const prop of checker.getPropertiesOfType(type)) {
      const node = prop.valueDeclaration;
      if (!node || node.getSourceFile() !== file || !(ts.isPropertySignature(node) || ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node))
        || !ts.isIdentifier(node.name) || ["__proto__", "constructor", "prototype"].includes(prop.name)) {
        throw new Error(`block_field_invalid: ${path}.${prop.name}`);
      }
      const optional = Boolean(prop.flags & ts.SymbolFlags.Optional);
      const shape = read(checker.getTypeOfSymbolAtLocation(prop, node), `${path}.${prop.name}`, optional, depth + 1);
      const description = ts.displayPartsToString(prop.getDocumentationComment(checker)).trim();
      if (description.length > 512) throw new Error(`block_description_invalid: ${path}.${prop.name}`);
      fields.push({ name: prop.name, shape, optional, ...(description ? { description } : {}) });
    }
    if (!fields.length) throw new Error(`block_empty_object: ${path}`);
    return { fields };
  }
  return read;
}
