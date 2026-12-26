/**
 * 从已注册的公开 Action 生成编辑器与原生预览共用的类型目录。
 * 只输出形状，不序列化实例、示例、上下文或实现。没有返回契约时要求调用方收窄 unknown。
 */
import { z } from "zod";
import { schema_type } from "../../application/SchemaType.js";
import type { BlockAction, BlockDefinition } from "../index.js";
import { value_schema, type BlockMethod } from "./Signature.js";

/** 优先使用公开的输入声明。无法转换的自定义校验仍由 City 在执行时完成。 */
function parameters(action: Pick<BlockAction, "input_schema">): string {
  try {
    const input = action.input_schema;
    const schema = input?.json_schema ?? (input?.zod && z.toJSONSchema(input.zod, { io: "input", unrepresentable: "any" }));
    if (schema) {
      const optional = schema.type === "object" && !(Array.isArray(schema.required) && schema.required.length);
      const type = schema_type(schema);
      return `payload${optional ? "?" : ""}: ${type === "{  }" && schema.additionalProperties === false ? "Record<string, never>" : type}`;
    }
  } catch { /* 非 JSON 契约不影响其他 Block 的编译。 */ }
  return "payload?: unknown";
}

/** 将返回文本作为 .d.ts 纳入 TypeScript 工程；目录应与目标 City 实际注册的实例一致。 */
export function block_declarations(blocks: readonly BlockDefinition[]): string {
  const entries: string[] = [];
  for (const block of blocks) {
    if (block.name === "then" || block.name === "run_action") continue;
    const metadata = block.constructor && Object.getOwnPropertyDescriptor(block.constructor, "metadata")?.value;
    const methods: readonly BlockMethod[] = Array.isArray(metadata?.methods) ? metadata.methods : [];
    const fields: string[] = [];
    for (const [name, action] of Object.entries(block.actions ?? {})) {
      if (name === "then") continue;
      const method = methods.find(item => item.name === name);
      const output = method ? schema_type(z.toJSONSchema(value_schema(method.result))) : "unknown";
      fields.push(`      readonly ${JSON.stringify(name)}: (${parameters(action)}) => Promise<${output}>;`);
    }
    if (fields.length) entries.push(`    readonly ${JSON.stringify(block.name)}: {\n${fields.sort().join("\n")}\n    };`);
  }
  return `import "@downcity/city/block";\ndeclare module "@downcity/city/block" {\n  interface CityBlockActions {\n${entries.sort().join("\n")}\n  }\n}\n`;
}
