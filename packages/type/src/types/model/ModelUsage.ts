/**
 * Downcity 模型 usage 协议模块。
 *
 * Provider Adapter 负责把厂商计量字段映射为累计 token 数，核心运行时不猜测缺失值。
 */

/** 单次模型 step 的标准累计 usage。 */
export interface ModelUsage {
  /** 已报告的输入 token 总数（含缓存）；缺省表示未知，不能当作零计费。 */
  input_tokens?: number;
  /** 已报告的输出 token 数量；缺省表示未知。 */
  output_tokens?: number;
  /** 已报告或在输入输出齐全时推导的总数；缺省表示未知。 */
  total_tokens?: number;
  /** 输入缓存命中 token 数量。 */
  cached_input_tokens?: number;
  /** 输入缓存写入 token 数量。 */
  cache_write_tokens?: number;
  /** 输出中的推理 token 数量。 */
  reasoning_tokens?: number;
}
