/** 隔离 Power 的持久声明、版本和受限读取端口。所有外部输入和存储恢复共用同一校验。 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PowerContext, PowerJsonObject, PowerJsonValue } from "../../power/index.js";

/** 与宿主程序使用不同的名字空间；生成代码不允许嵌套调用其它生成代码。 */
export const generated_id = z.string().regex(/^gen_[a-z][a-z0-9_]{0,39}$/u);
export const version = z.string().regex(/^[a-f0-9]{64}$/u);
export const dependency = z.strictObject({
  power: z.string().regex(/^(?!gen_)[a-z][a-z0-9_-]{0,63}$/u),
  action: z.string().regex(/^[a-z][a-z0-9_.-]{0,95}$/u),
});
export const definition = z.strictObject({
  id: generated_id,
  description: z.string().trim().min(1).max(512),
  reads: z.array(dependency).max(8),
  code: z.string().min(1).max(16384),
  instruction: z.string().trim().min(1).max(4096).optional(),
});
/** 交给模型的指令从已审批定义读取，程序只能交接数据，不能用外部消息构造指令。 */
export const result_schema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("done"), value: z.json() }),
  z.strictObject({ kind: z.literal("ask"), data: z.json() }),
]);
export const run_input = z.strictObject({ version, data: z.json() });
export const read_input = dependency.extend({ payload: z.json().optional() });
export const catalog = z.strictObject({
  versions: z.array(z.strictObject({ source: definition, version, author: z.string().min(1) })),
  active: z.record(generated_id, version),
});

/** 已规范化的完整源码与声明。 */
export type GeneratedSource = z.infer<typeof definition>;
/** 持久版本和每个 Power 唯一的生效指针。 */
export type GeneratedCatalog = z.infer<typeof catalog>;
/** 传入宿主的唯一调用请求。 */
export type GeneratedRead = z.infer<typeof read_input>;
/** 真实调用和样例替身只提供一个 JSON 请求 / 响应接口。 */
export type ReadPort = (request: GeneratedRead, signal: AbortSignal) => Promise<PowerJsonValue>;
/** 每次读取均使用真实 Work Session 重新验证身份。 */
export type BindRead = (context: PowerContext) => Promise<ReadPort>;

/** 使用固定字段顺序，避免不同存储后端的键排序改变版本。 */
export function source_version(source: GeneratedSource): string {
  return createHash("sha256").update(JSON.stringify(definition.parse(source))).digest("hex");
}

/** 同时向模型目录与实际执行器提供输入约束。 */
export function schema(zod: z.ZodType) {
  return { zod, json_schema: z.toJSONSchema(zod, { io: "input" }) as PowerJsonObject };
}
