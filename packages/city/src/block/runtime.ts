/**
 * Block Action 类型辅助。
 *
 * 这些函数只保留输入的精确类型，不创建隐藏容器或额外生命周期。
 * Block 基类在 `./Block.js`。
 */

import type { z } from "zod";
import type { BlockJsonValue } from "./types/Json.js";
import type {
  BlockAction,
  BlockActionInputSchema,
  BlockActionResult,
} from "./types/BlockRuntime.js";

/** 从 Zod schema 推导 JSON 输入。 */
type InferZodJson<TSchema extends z.ZodTypeAny> = z.infer<TSchema> extends BlockJsonValue
  ? z.infer<TSchema>
  : BlockJsonValue;

/** 创建 Action 时接受的完整定义。 */
export type CreateBlockActionOptions<TInput extends BlockJsonValue, TResult extends BlockJsonValue> =
  Omit<BlockAction<TInput, TResult>, "input_schema"> & {
    /** Zod schema 或完整 schema 定义。 */
    readonly input_schema?: z.ZodTypeAny | BlockActionInputSchema<TInput>;
  };

/** 归一化 Action 输入 schema。 */
function normalize_input_schema<TInput extends BlockJsonValue>(
  input_schema: z.ZodTypeAny | BlockActionInputSchema<TInput> | undefined,
): BlockActionInputSchema<TInput> | undefined {
  if (!input_schema) return undefined;
  if (typeof (input_schema as z.ZodTypeAny).safeParse === "function") {
    return { zod: input_schema as z.ZodTypeAny };
  }
  return input_schema as BlockActionInputSchema<TInput>;
}

/** 创建带类型推导的 Block Action。 */
export function create_action<TSchema extends z.ZodTypeAny, TResult extends BlockJsonValue = BlockJsonValue>(
  options: CreateBlockActionOptions<InferZodJson<TSchema>, TResult> & {
    /** 用于推导 payload 的 Zod schema。 */
    readonly input_schema: TSchema;
  },
): BlockAction<InferZodJson<TSchema>, TResult> & {
  /** 归一化后保留原始校验器，供目录识别带输入约束的动作。 */
  readonly input_schema: { /** 动作的输入校验器。 */ readonly zod: TSchema };
};

/** 创建不依赖 Zod 推导的 Block Action。 */
export function create_action<TResult extends BlockJsonValue = BlockJsonValue>(
  options: CreateBlockActionOptions<BlockJsonValue, TResult>,
): BlockAction<BlockJsonValue, TResult>;

export function create_action(
  options: CreateBlockActionOptions<BlockJsonValue, BlockJsonValue>,
): BlockAction<BlockJsonValue, BlockJsonValue> {
  const { input_schema, ...definition } = options;
  return {
    ...definition,
    ...(input_schema ? { input_schema: normalize_input_schema(input_schema) } : {}),
  };
}

/** Action 执行器常用返回类型别名。 */
export type AnyBlockActionResult = BlockActionResult<BlockJsonValue>;
