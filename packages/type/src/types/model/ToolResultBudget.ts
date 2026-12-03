/**
 * 模型工具结果的统一披露预算。字节数包含最终 JSON 的转义与包装；
 * 源读取窗口和媒体载荷各自管理资源，本策略只约束模型可见的 JSON 结果。
 */

/** 工具按职责声明结果类别；未声明的工具采用普通预算。 */
export type ToolResultBudget = "default" | "content";

/** 保留异构工具注册表的输入类型，选择器与工具执行器使用相同的双变协议。 */
export type ToolResultBudgetSelector<TInput = unknown> = {
  /** 从本次调用输入选择已注册的预算类别；不读取结果，也不执行工具。 */
  select(input: TInput): ToolResultBudget;
}["select"];

/** 普通工具结果的完整 JSON 预算。 */
export const default_result_bytes = 16 * 1024;
/** 文件正文、网页正文、日志和 lookup 页的完整 JSON 预算。 */
export const content_result_bytes = 32 * 1024;
/** 框架允许的绝对上限；当前没有默认工具使用该值。 */
export const max_result_bytes = 64 * 1024;

/** 从工具明确声明的类别取得预算，不检查业务返回值。 */
export function tool_result_bytes(budget: ToolResultBudget = "default"): number {
  return budget === "content" ? content_result_bytes : default_result_bytes;
}
