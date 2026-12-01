/**
 * Presentation 的有界列表与输入转换函数。
 * 所有操作返回新值，不持有状态；OpenUI store 仍是交互数据的唯一所有者。
 * 列表最多 1000 项，JSON 深度最多 8 层、总节点最多 10000，拒绝原型属性。
 */
import { defineFunction as define_openui_function, type DefinedFunction } from "@openuidev/lang-core";
import { z } from "zod";

/** JSON Schema 不携带 refine；在真实函数执行边界重新验证完整 Zod 契约。 */
function define_bounded_function<T extends z.ZodObject, R extends z.ZodType>(config: DefinedFunction<T, R>) {
  return define_openui_function({ ...config, fn: (args) => config.returns!.parse(config.fn(config.params.parse(args))) as ReturnType<typeof config.fn> });
}

const forbidden_fields = new Set(["__proto__", "constructor", "prototype"]);
const field_schema = z.string().min(1).max(100).refine((value) => !forbidden_fields.has(value));
const scalar_schema = z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()]);

/** 在进入函数时统一检查数据预算，避免复制无界对象或带执行能力的值。 */
function is_bounded_json(value: unknown): boolean {
  let remaining = 10000;
  function visit(item: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 8) return false;
    if (item === null || typeof item === "boolean") return true;
    if (typeof item === "string") return item.length <= 4096;
    if (typeof item === "number") return Number.isFinite(item);
    if (Array.isArray(item)) return item.length <= 1000 && item.every((child) => visit(child, depth + 1));
    if (!item || typeof item !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(item))) return false;
    return Object.entries(item).every(([key, child]) => !forbidden_fields.has(key) && key.length <= 100 && visit(child, depth + 1));
  }
  return visit(value, 0);
}

const json_schema = z.unknown().refine(is_bounded_json, "Expected bounded JSON data");
const items_schema = z.array(z.unknown()).max(1000).refine(is_bounded_json, "Expected bounded JSON list");
const record_schema = z.record(z.string(), z.unknown()).refine(is_bounded_json, "Expected bounded JSON object");
const match_parameters = z.object({
  items: items_schema.describe("Source JSON list, at most 1000 items."),
  field: field_schema.describe("Own field to compare; prototype fields are forbidden."),
  // 默认 null 也让当前求值器将显式 null 视为有效参数，而非尚未生成的必填值。
  value: scalar_schema.default(null).describe("Primitive value compared with strict equality; defaults to null."),
});

/** 仅匹配自有字段；缺失字段不等同于 null。 */
function matches(item: unknown, field: string, value: unknown): boolean {
  return Boolean(item && typeof item === "object" && !Array.isArray(item) && Object.hasOwn(item, field) && (item as Record<string, unknown>)[field] === value);
}

export const APPEND = define_bounded_function({
  name: "Append",
  description: "Return a new list with one JSON item appended. Maximum 1000 items; bounded JSON only.",
  params: z.object({ items: items_schema.max(999).describe("Source list with room for one item."), item: json_schema.default(null).describe("JSON item to append; defaults to null.") }),
  returns: items_schema,
  fn: ({ items, item }) => [...items, item],
});
export const REMOVE = define_bounded_function({
  name: "Remove",
  description: "Return a new list excluding all items whose own field strictly equals value. Use stable ids, not display names.",
  params: match_parameters,
  returns: items_schema,
  fn: ({ items, field, value }) => items.filter((item) => !matches(item, field, value)),
});
export const UPDATE = define_bounded_function({
  name: "Update",
  description: "Return a new list, shallow-merging patch into each matching object. Unmatched items keep their values.",
  params: match_parameters.extend({ patch: record_schema.describe("Own JSON fields to merge into matching objects.") }),
  returns: items_schema,
  fn: ({ items, field, value, patch }) => items.map((item) => matches(item, field, value) ? { ...(item as Record<string, unknown>), ...patch } : item),
});
export const FIND = define_bounded_function({
  name: "Find",
  description: "First item whose own field strictly equals value, or null when absent.",
  params: match_parameters,
  returns: json_schema,
  fn: ({ items, field, value }) => items.find((item) => matches(item, field, value)) ?? null,
});
export const INDEX_OF = define_bounded_function({
  name: "IndexOf",
  description: "Index of the first item whose own field strictly equals value; -1 when absent.",
  params: match_parameters,
  returns: z.number().int().min(-1).max(999),
  fn: ({ items, field, value }) => items.findIndex((item) => matches(item, field, value)),
});
export const TO_NUMBER = define_bounded_function({
  name: "ToNumber",
  description: "Finite number from a number or trimmed decimal string; null for blank/invalid input. Check null and range before calculating.",
  params: z.object({ value: z.unknown().describe("Number or decimal string from an input field.") }),
  returns: z.number().finite().nullable(),
  fn: ({ value }) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string" || value.length > 100) return null;
    const text = value.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  },
});
export const TRIM = define_bounded_function({
  name: "Trim",
  description: "Trim surrounding whitespace from a string, up to 4096 characters.",
  params: z.object({ value: z.string().max(4096).describe("Text input to trim.") }),
  returns: z.string().max(4096),
  fn: ({ value }) => value.trim(),
});

/** 与组件目录一起导出，生成 schema 与模型说明时使用同一组函数。 */
export const PRESENTATION_LIST_FUNCTIONS = [APPEND, REMOVE, UPDATE, FIND, INDEX_OF, TO_NUMBER, TRIM];
