/** JSON schema 到声明文本；复杂度保持在公开数据协议内。 */
export function schema_type(schema: Record<string, unknown>): string {
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (Array.isArray(schema.enum)) return schema.enum.map(value => JSON.stringify(value)).join(" | ");
  for (const key of ["anyOf", "oneOf"]) if (Array.isArray(schema[key])) return (schema[key] as Record<string, unknown>[]).map(schema_type).join(" | ");
  if (Array.isArray(schema.type)) return schema.type.map(type => schema_type({ ...schema, type })).join(" | ");
  switch (schema.type) {
    case "string": return "string";
    case "number": case "integer": return "number";
    case "boolean": return "boolean";
    case "null": return "null";
    case "array": return `Array<${schema_type((schema.items ?? {}) as Record<string, unknown>)}>`;
    case "object": {
      const required = new Set((schema.required ?? []) as string[]);
      const fields = Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>).map(([key, value]) => `${JSON.stringify(key)}${required.has(key) ? "" : "?"}: ${schema_type(value)}`);
      if (schema.additionalProperties && typeof schema.additionalProperties === "object") fields.push(`[key: string]: ${schema_type(schema.additionalProperties as Record<string, unknown>)}`);
      return `{ ${fields.join("; ")} }`;
    }
    default: return "unknown";
  }
}
