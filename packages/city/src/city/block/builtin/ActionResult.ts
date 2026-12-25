/** 内建动作共享的业务错误和回执格式。输入、审批和取消由 City 调度器处理。 */
import type { BlockActionResult, BlockJsonValue } from "@/block/index.js";

/** city 动作可预期的失败码；用于区分模型可自行纠正与不可重试的情况。 */
export type CityActionErrorCode =
  | "not_found"
  | "unsupported_action"
  | "invalid_args"
  | "internal";

/** city 动作可预期的运行时错误。 */
export class CityActionError extends Error {
  /** 机器可读错误码。 */
  readonly code: CityActionErrorCode;

  /** 便于定位的补充信息。 */
  readonly detail: Record<string, unknown> | null;

  constructor(input: {
    /** 机器可读错误码。 */
    readonly code: CityActionErrorCode;
    /** 面向模型的一句话说明。 */
    readonly message: string;
    /** 便于定位的补充信息。 */
    readonly detail?: Record<string, unknown> | null;
  }) {
    super(input.message);
    this.name = "CityActionError";
    this.code = input.code;
    this.detail = input.detail ?? null;
  }
}

/** 保留可预期错误的业务详情；其他异常只返回原有的文本说明。 */
export async function action_result(action_name: string, run: () => Promise<unknown>): Promise<BlockActionResult> {
  try {
    const data = await run();
    return { success: true, data: (data ?? null) as BlockJsonValue, message: `${action_name} completed` };
  } catch (error) {
    const message = error instanceof CityActionError ? error.message : String(error);
    return {
      success: false, error: message, message,
      ...(error instanceof CityActionError && error.detail ? { data: error.detail as BlockJsonValue } : {}),
    };
  }
}
