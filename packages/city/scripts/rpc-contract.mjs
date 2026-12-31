/** 从已注册的 @rpc 方法读取 JSON 形状。未知类型、含歧义的联合或递归引用必须在构建时处理。 */
import ts from 'typescript';

/** 获取公开签名，资源名和方法名来自 Manifest 注册表。 */
export function rpc_signature(checker, node, output) {
  const flags = ts.TypeFlags;
  const active = new Set();
  function shape(type) {
    if (['RpcJson', 'JSONType', 'JsonValue'].includes(type.aliasSymbol?.name)) return { type: 'json' };
    // TypeScript 展开可缺省的递归 JSON 联合时不再保留外层 aliasSymbol。
    if (type.isUnion() && /^(JsonValue|JSONType|RpcJson) \| undefined$/.test(checker.typeToString(type))) return { type: 'json', optional: true };
    if (active.has(type)) throw Error(`Recursive RPC type: ${checker.typeToString(type)}`);
    active.add(type);
    try {
      if (type.flags & flags.Boolean) return { type: 'boolean' };
      if (type.flags === flags.Number) return { type: 'number' };
      if (type.flags === flags.String) return { type: 'string' };
      if (type.isStringLiteral()) return { type: 'string', values: [type.value] };
      if (checker.isArrayType(type)) return { type: 'array', items: shape(checker.getTypeArguments(type)[0]) };
      const options = type.isUnion() ? type.types : [type];
      const optional = options.some(t => t.flags === flags.Undefined);
      const nullable = options.some(t => t.flags === flags.Null);
      const present = options.filter(t => !(t.flags & (flags.Null | flags.Undefined)));
      if (optional || nullable) {
        const inner = shape(checker.getNonNullableType(type));
        return { ...inner, ...(optional && { optional }), ...(nullable && { nullable }) };
      }
      if (present.every(t => t.isStringLiteral())) return { type: 'string', values: present.map(t => t.value) };
      if (!present.every(t => t.flags & flags.Object && !checker.isArrayType(t) && !checker.getIndexInfosOfType(t).length && !t.getCallSignatures().length)) {
        throw Error(`Unsupported RPC type: ${checker.typeToString(type)}`);
      }
      // 如 stop 的两种结果仅相差 turn_id，取字段超集；互斥变体不能被悄悄放宽。
      const variants = present.map(t => t.getProperties());
      const fields = Object.create(null);
      const widest = variants.reduce((a, b) => a.length >= b.length ? a : b);
      if (!widest.length) throw Error(`Empty RPC object: ${checker.typeToString(type)}`);
      for (const field of widest) {
        if (!/^[a-z][a-z0-9_]*$/.test(field.name)) throw Error(`Invalid wire field: ${field.name}`);
        fields[field.name] = shape(checker.getTypeOfSymbol(field));
      }
      for (const variant of variants.filter(v => v !== widest)) {
        for (const field of variant) {
          if (JSON.stringify(fields[field.name]) !== JSON.stringify(shape(checker.getTypeOfSymbol(field)))) {
            throw Error(`Conflicting RPC field: ${field.name}`);
          }
        }
      }
      if (variants.length > 1) {
        const conditional = widest.filter(field => variants.some(v => !v.some(other => other.name === field.name)));
        if (conditional.length > 1) throw Error('Ambiguous RPC result variants');
        for (const field of conditional) fields[field.name].optional = true;
      }
      return { type: 'object', fields };
    } finally { active.delete(type); }
  }
  const fields = Object.create(null);
  for (const param of node.parameters) {
    const name = param.name.text;
    if (!/^[a-z][a-z0-9_]*$/.test(name)) throw Error(`Invalid wire argument: ${name}`);
    fields[name] = shape(checker.getTypeAtLocation(param));
    if (param.initializer || param.questionToken) fields[name].optional = true;
  }
  return { input: { type: 'object', fields }, output: shape(output) };
}
