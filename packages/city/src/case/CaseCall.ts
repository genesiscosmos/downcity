/**
 * 本地 Case SDK 调用与可靠内核命令的窄转换。
 * 只生成一次调用键，不参与事务、调度或语义判断；低层显式键通过调用选项传入。
 */
import { randomUUID as random_uuid } from "node:crypto";
import type { CaseCallOptions } from "./types/CaseCall.js";

/** 普通载荷加上本次调用的宿主键；不接受被废弃的载荷内 operation_key。 */
export function case_command<TInput extends object>(input: TInput, options?: CaseCallOptions): TInput & {
  /** 保持整个本次调用不变、由可信 SDK 提交给 Core 的操作键。 */
  operation_key: string;
} {
  if (Object.hasOwn(input, "operation_key")) throw new Error("case_operation_key_in_payload: use call options idempotency_key");
  const operation_key = options?.idempotency_key ?? random_uuid();
  if (typeof operation_key !== "string" || !operation_key.trim() || operation_key.length > 512) throw new Error("case_idempotency_key_invalid");
  return { ...input, operation_key };
}
