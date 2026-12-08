/** Gemini JSON 边界、工具/输出 schema 契约与 usage 快照映射；不推断模型代际或缺失计量。 */
import type { ModelJsonValue, ModelUsage } from "@downcity/type";
import type { GeminiPart } from "../../../types/GeminiProtocol.js";

/** 严格对象检查；固定错误文案不回显原始数据。 */
export function gemini_object(value: unknown): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Gemini object");
  return value as Record<string, any>;
}

/** 输出和续接使用同一 part 语法，拒绝未知输出种类和非标准参数分片。 */
export function gemini_part(value: unknown): GeminiPart {
  const part = gemini_object(value);
  if (Object.keys(part).some(key => !["text", "thought", "thoughtSignature", "functionCall"].includes(key))) throw new Error("Unsupported Gemini part field");
  if (part.text !== undefined && typeof part.text !== "string" || part.thought !== undefined && typeof part.thought !== "boolean"
    || part.thoughtSignature !== undefined && (typeof part.thoughtSignature !== "string" || !part.thoughtSignature)) throw new Error("Invalid Gemini part");
  if (part.functionCall !== undefined) {
    if (part.text !== undefined || part.thought !== undefined) throw new Error("Ambiguous Gemini part");
    const call = gemini_object(part.functionCall);
    if (Object.keys(call).some(key => !["id", "name", "args"].includes(key))
      || typeof call.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/u.test(call.name)
      || call.id !== undefined && (typeof call.id !== "string" || !call.id.trim())) throw new Error("Unsupported Gemini function call");
    if (call.args !== undefined) gemini_object(call.args);
  } else if (part.text === undefined && !part.thoughtSignature) throw new Error("Empty Gemini part");
  return structuredClone(part) as GeminiPart;
}

/**
 * FunctionDeclaration.parametersJsonSchema 接受 JSON Schema 对象，完整保留调用方约束。
 * 不套用 GenerationConfig.responseJsonSchema 的子集，也不转换为旧 parameters；
 * 上游对具体关键字的支持由该端点校验，拒绝会通过标准上游错误返回。
 */
export function gemini_tool_schema(value: ModelJsonValue): ModelJsonValue {
  gemini_object(value);
  return structuredClone(value);
}

/**
 * 结构化输出使用明确的 JSON Schema 子集；拒绝 oneOf 等上游会弱化的约束。
 * properties/$defs 的键是用户属性名，只有其值按 schema 检查。
 */
export function gemini_schema(value: ModelJsonValue): ModelJsonValue {
  const allowed = new Set(["$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items", "prefixItems",
    "minItems", "maxItems", "minimum", "maximum", "anyOf", "properties", "additionalProperties", "required", "propertyOrdering"]);
  const walk = (item: unknown): void => {
    const schema = gemini_object(item);
    if (Object.keys(schema).some(key => !allowed.has(key))) throw new Error("Unsupported Gemini JSON Schema keyword");
    if (schema.$ref !== undefined && Object.keys(schema).some(key => !key.startsWith("$"))) throw new Error("Gemini $ref cannot have sibling constraints");
    for (const key of ["properties", "$defs"]) if (schema[key] !== undefined) Object.values(gemini_object(schema[key])).forEach(walk);
    for (const key of ["items", "additionalProperties"]) if (schema[key] !== undefined && typeof schema[key] !== "boolean") walk(schema[key]);
    for (const key of ["prefixItems", "anyOf"]) if (schema[key] !== undefined) {
      if (!Array.isArray(schema[key])) throw new Error("Invalid Gemini JSON Schema array");
      schema[key].forEach(walk);
    }
  };
  walk(value);
  return structuredClone(value);
}

/**
 * usageMetadata 每次是完整快照，替换而非累加；工具 prompt token 属于输入。
 * 候选与 thought 都报告时才派生完整 output；total 由上游保留，不反推缺失字段。
 * 未报告 thoughts 时 candidatesTokenCount 仅在 total 证实无额外输出时可当完整 output。
 */
export function gemini_usage(value: unknown): ModelUsage {
  const raw = gemini_object(value);
  for (const key of ["promptTokenCount", "candidatesTokenCount", "totalTokenCount", "cachedContentTokenCount", "thoughtsTokenCount", "toolUsePromptTokenCount"]) {
    if (raw[key] !== undefined && (!Number.isSafeInteger(raw[key]) || raw[key] < 0)) throw new Error("Invalid Gemini token usage");
  }
  const usage: ModelUsage = {};
  if (raw.promptTokenCount !== undefined) usage.input_tokens = raw.promptTokenCount + (raw.toolUsePromptTokenCount ?? 0);
  if (raw.candidatesTokenCount !== undefined && raw.thoughtsTokenCount !== undefined) usage.output_tokens = raw.candidatesTokenCount + raw.thoughtsTokenCount;
  else if (raw.candidatesTokenCount !== undefined && usage.input_tokens !== undefined && raw.totalTokenCount === usage.input_tokens + raw.candidatesTokenCount) usage.output_tokens = raw.candidatesTokenCount;
  if (raw.totalTokenCount !== undefined) usage.total_tokens = raw.totalTokenCount;
  if (raw.cachedContentTokenCount !== undefined) usage.cached_input_tokens = raw.cachedContentTokenCount;
  if (raw.thoughtsTokenCount !== undefined) usage.reasoning_tokens = raw.thoughtsTokenCount;
  if (usage.total_tokens !== undefined && usage.input_tokens !== undefined && usage.output_tokens !== undefined && usage.total_tokens !== usage.input_tokens + usage.output_tokens) throw new Error("Inconsistent Gemini token usage");
  for (const count of Object.values(usage)) if (!Number.isSafeInteger(count)) throw new Error("Gemini token usage exceeds safe integer");
  if (usage.cached_input_tokens !== undefined && usage.input_tokens !== undefined && usage.cached_input_tokens > usage.input_tokens
    || usage.reasoning_tokens !== undefined && usage.output_tokens !== undefined && usage.reasoning_tokens > usage.output_tokens) throw new Error("Invalid Gemini usage subset");
  return usage;
}
