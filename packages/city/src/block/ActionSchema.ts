/** 将同一调用契约投影到工具索引、SDK 查询和请求级 Prompt。实际执行仍由 Zod 校验。 */
import { z } from "zod";
import type { BlockActionInputSchema, BlockJsonObject } from "./index.js";

/** 无法表达时明确拒绝推测参数，避免将未知约束描述为任意输入。 */
export function action_schema(schema?: BlockActionInputSchema): BlockJsonObject {
  if (schema?.json_schema) return schema.json_schema;
  if (!schema?.zod) return { type: "object", properties: {}, additionalProperties: false };
  try {
    return z.toJSONSchema(schema.zod, { io: "input" }) as BlockJsonObject;
  } catch {
    return { not: {}, description: "Input schema unavailable. Provide an explicit json_schema." };
  }
}
