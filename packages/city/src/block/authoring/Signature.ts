/** Action 与 Event 共享 JSON 结构及运行时校验。 */
import { z } from "zod";
import type { BlockJsonObject, BlockJsonValue } from "../index.js";

const scalars = { string: z.string(), number: z.number(), boolean: z.boolean() };
export type BlockScalar = keyof typeof scalars;

/** 可由 JSON 无损表达的标量、同质数组与封闭对象。 */
export type BlockShape = BlockScalar | {
  /** 值可以显式为 null；是否允许省略键由 BlockField.optional 独立决定。 */
  readonly nullable: BlockShape;
} | {
  /** 字符串字面量的非空候选集合，按编译器读取顺序保存。 */
  readonly choices: readonly string[];
} | {
  /** 每个数组元素的契约。 */
  readonly items: BlockShape;
} | {
  /** 所有允许的具名字段。 */
  readonly fields: readonly BlockField[];
};

/** 方法参数与对象属性共享同一套存在性及说明规则。 */
export interface BlockField {
  /** JSON 键，参数按声明顺序映射。 */
  readonly name: string;
  /** 递归生成的值类型。 */
  readonly shape: BlockShape;
  /** 真值表示允许缺少该键。 */
  readonly optional: boolean;
  /** 源码中的属性说明，供 Agent 阅读。 */
  readonly description?: string;
}

/** 手动注册可信 Block 时由产品提供的只读请求端口。 */
export type BlockGet = (url: string, query: BlockJsonObject, signal: AbortSignal) => Promise<unknown>;

/** 编译后保留参数顺序，将 Agent 的具名对象映射到 TS 方法的位置参数。 */
export interface BlockMethod {
  /** 编译时确定的访问性质；常驻类必须由方法显式声明。 */
  readonly access: "read" | "write";
  /** 方法名也是动作名。 */
  readonly name: string;
  /** 供 Agent 查阅的动作说明。 */
  readonly description: string;
  /** 依源码顺序排列的参数契约。 */
  readonly parameters: readonly BlockField[];
  /** 审核时固定的 HTTPS 地址，缺省时禁止请求。 */
  readonly http?: string;
  /** 解开 Promise 后的业务返回值类型。 */
  readonly result: BlockShape;
}

/** 每一层对象都拒绝额外键，数组递归检查每一项。 */
function value_schema(shape: BlockShape): z.ZodType {
  if (typeof shape === "string") return scalars[shape];
  if ("nullable" in shape) return value_schema(shape.nullable).nullable();
  if ("choices" in shape) return z.enum(shape.choices);
  if ("items" in shape) return z.array(value_schema(shape.items));
  return fields_schema(shape.fields);
}

export function fields_schema(fields: readonly BlockField[]) {
  return z.strictObject(Object.fromEntries(fields.map(field => {
    const value = value_schema(field.shape);
    const schema = field.optional ? value.optional() : value;
    return [field.name, field.description ? schema.describe(field.description) : schema];
  })));
}

/** 两种执行方式必须使用同一个严格对象契约。 */
export function method_input(method: BlockMethod) {
  return fields_schema(method.parameters);
}

/** 注册时从同一份方法签名导出两端契约，使调用方无需识别目标的运行环境。 */
export function method_schemas(method: BlockMethod) {
  const zod = method_input(method);
  return {
    input_schema: { zod, json_schema: z.toJSONSchema(zod, { io: "input" }) as BlockJsonObject },
    output_schema: z.toJSONSchema(value_schema(method.result)) as BlockJsonObject,
  };
}

/** 校验解开 Promise 后的业务数据。 */
export function method_output(method: BlockMethod, value: unknown): BlockJsonValue {
  return value_schema(method.result).parse(value) as BlockJsonValue;
}
