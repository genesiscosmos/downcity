/**
 * Case 本地 SDK 的调用选项与业务输入。普通业务参数不携带宿主操作键。
 * 每次 SDK 调用生成自己的键；应用需要跨调用/跨重启去重时显式保存 idempotency_key。
 * CaseCore 和低层 Case Power 的可靠命令仍保留 operation_key 契约。
 */
import type { CasePublishInput as CasePublishCommand } from "./Case.js";

/** 与业务正文分开的可选调用控制。 */
export interface CaseCallOptions {
  /** 应用自行保存的稳定调用键；同键同内容取回原回执，同键异内容冲突。省略时由 SDK 为本次调用生成 UUID。 */
  idempotency_key?: string;
}

/** 从可靠内核命令提取业务载荷，不将 operation_key 暴露为普通 SDK 必填字段。 */
export type CaseCallInput<TCommand extends {
  /** 仅由可信宿主提交给内核的稳定操作键。 */
  operation_key: string;
}> = Omit<TCommand, "operation_key">;

/** 本地 SDK 的公开表达及可选文本版本载荷。 */
export type CasePublishInput = CaseCallInput<CasePublishCommand>;
