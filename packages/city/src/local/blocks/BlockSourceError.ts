/** Block错误只输出宿主定义文案，底层进程 stderr 和入口异常不直接进入协议。 */
import type { BlockSourceError } from "../types/BlockSource.js";

/** 带稳定退出码与阶段的Block操作异常。 */
export class BlockSourceFailure extends Error {
  constructor(readonly code: string, message: string, readonly stage: BlockSourceError["stage"], readonly exit_code = 1, readonly details?: Record<string, unknown>) {
    super(message);
    this.name = "BlockSourceFailure";
  }

  /** 不输出 stack、源码内容或底层 URL。 */
  to_result(): BlockSourceError {
    return { code: this.code, message: this.message, stage: this.stage, ...(this.details ? { details: this.details } : {}) };
  }
}

/** 未识别异常不能把Block秘密意外转成可展示错误。 */
export function block_source_error(error: unknown, stage: BlockSourceError["stage"]): BlockSourceError {
  return error instanceof BlockSourceFailure ? error.to_result() : { code: `${stage}_failed`, message: error instanceof Error ? error.message : String(error), stage };
}
