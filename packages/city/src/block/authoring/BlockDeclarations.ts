/**
 * 从已注册的公开 Action 生成编辑器与原生预览共用的类型目录。
 * 只输出形状，不序列化实例、示例、上下文或实现。没有返回契约时要求调用方收窄 unknown。
 */
import { z } from "zod";
import { action_directory, type ActionDirectory } from "./ActionDirectory.js";
import { schema_type } from "../../application/SchemaType.js";
import type { BlockAction, BlockDefinition } from "../index.js";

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

/** 订阅预览和原生调用共享同一套参数可选性及业务返回值。 */
export function action_type(action: Pick<BlockAction, "input_schema" | "output_schema">): string {
  const output = action.output_schema ? schema_type(action.output_schema) : "unknown";
  return `(${parameters(action)}) => Promise<${output}>`;
}

/** 将返回文本作为 .d.ts 纳入 TypeScript 工程；目录应与目标 City 实际注册的实例一致。 */
export function block_declarations(blocks: readonly BlockDefinition[]): string {
  const entries: string[] = [];
  for (const block of blocks) {
    if (block.name === "then" || block.name === "run_action") continue;
    const actions = block.actions ?? {};
    const directory = action_directory(block.name, Object.keys(actions));
    function render(node: ActionDirectory, indent: string): string {
      const fields: string[] = [];
      for (const [key, child] of node) {
        const field = `${indent}  readonly ${JSON.stringify(key)}: `;
        if (typeof child !== "string") {
          fields.push(`${field}${render(child, indent + "  ")};`);
          continue;
        }
        fields.push(`${field}${action_type(actions[child]!)};`);
      }
      return `{\n${fields.join("\n")}\n${indent}}`;
    }
    if (directory.size) entries.push(`    readonly ${JSON.stringify(block.name)}: ${render(directory, "    ")};`);
  }
  return `import "@downcity/city/block";\ndeclare module "@downcity/city/block" {\n  interface CityBlockActions {\n${entries.sort().join("\n")}\n  }\n}\n`;
}
