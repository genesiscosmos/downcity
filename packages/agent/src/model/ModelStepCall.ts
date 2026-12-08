/**
 * 最终模型请求的唯一装配边界，供发送和请求前预算共同使用。
 * 普通 Step 不配置输出上限；输入预算单独预留输出空间，工具 Schema 与 system 按真实格式估算。
 */
import { z } from "zod";
import type { ModelCall, ModelJsonValue, SessionSystemMessage } from "@downcity/type";
import type { BoundAgentTool } from "@/types/tool/BoundAgentTool.js";
import type { ModelMessage } from "@downcity/type";

/** 构造执行和预算共用的最终请求，不读取或修改 canonical 历史。 */
export function build_model_step_call(system: SessionSystemMessage[], messages: ModelMessage[], tools: Record<string, BoundAgentTool>): ModelCall {
  return {
    messages: [...system.map(message => ({ role: "system" as const,
      content: [{ type: "text" as const, text: typeof message === "string" ? message : String(message.content ?? "") }] })), ...messages],
    tools: Object.entries(tools).map(([name, tool]) => ({
      name, description: tool.description ?? "", input_schema: read_input_schema(tool.input_schema),
    })),
  };
}

/** 将工具当前的 JSON Schema 或 Zod Schema 收敛为协议 JSON Schema。 */
function read_input_schema(value: unknown): Record<string, ModelJsonValue> {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  if (record.jsonSchema && typeof record.jsonSchema === "object") return record.jsonSchema as Record<string, ModelJsonValue>;
  try { return z.toJSONSchema(value as z.ZodType) as Record<string, ModelJsonValue>; }
  catch { return record as Record<string, ModelJsonValue>; }
}
