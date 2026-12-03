/** 标准上游 codec 与 SSE transport 的内部契约，不进入公开根导出。 */
import type { ModelStreamEvent } from "@downcity/type";
/** SSE framing 后的完整事件。 */
export interface UpstreamSSEFrame {
  /** SSE event 字段；没有显式名称时为空串。 */
  event: string;
  /** 合并多行 data 的原始字符串。 */
  data: string;
}
/** 各协议私有的单次调用状态机。 */
export interface StandardAIStreamState {
  /** 接受完整 SSE 帧；返回 true 表示上游已确定终态。 */
  accept(frame: UpstreamSSEFrame): boolean;
  /** EOF 或确定终态后验证状态，并发出唯一 model_finish；断流应抛错。 */
  finish(): void;
}
/** 编码器输出的事件回调。 */
export type EmitModelEvent = (event: ModelStreamEvent) => void;

/** Chat Completions 的单个工具累计状态，身份稳定后可即时发增量。 */
export interface CompletionsToolState {
  /** 上游工具调用 ID，不允许中途变化。 */
  id: string;
  /** 名称分片的累计结果，必须与声明工具匹配才提前发布。 */
  name: string;
  /** 用于最终 JSON 解析的参数累计原文，上限 1 MiB 字符。 */
  text: string;
  /** 等待稳定身份前的参数片段；发布后立即清空。 */
  deltas: string[];
  /** 是否已向消费方发出 tool_call_start。 */
  started: boolean;
}

/** Responses 的单个 output item 累计状态。 */
export interface ResponsesItemState {
  /** 上游 item 原始身份及类型；JSON 边界由协议校验。 */
  raw: Record<string, any>;
  /** function_call arguments 的累计原文。 */
  text: string;
  /** output_item.done 是否已确认。 */
  done: boolean;
  /** message 各 content_index 的增量文本，按首次出现顺序保存。 */
  parts: Map<number, string>;
  /** reasoning 各 summary_index 的增量摘要，按首次出现顺序保存。 */
  summary: Map<number, string>;
}

/** Anthropic 的单个 content block 累计状态。 */
export interface AnthropicBlockState {
  /** content_block_start 原文，包括 redacted thinking 数据。 */
  raw: Record<string, any>;
  /** text、thinking 或 input_json 的累计原文。 */
  text: string;
  /** thinking 签名各分片的累计结果。 */
  signature: string;
  /** content_block_stop 是否已确认。 */
  done: boolean;
}

/** 工具 JSON 解码的安全结果。 */
export interface ParsedToolInput {
  /** 成功解析的 JSON；解析失败时为空对象。 */
  input: import("@downcity/type").ModelJsonValue;
  /** 不包含原始参数或供应商异常的固定错误说明。 */
  input_error?: string;
}
