/**
 * Downcity 模型流事件协议模块。
 *
 * 所有增量内容通过稳定 content_id 形成可校验的 start、delta、finish 生命周期。
 */

import type { ModelJsonValue } from "./ModelJson.js";
import type { ModelError } from "./ModelError.js";
import type { ModelUsage } from "./ModelUsage.js";
import type { ModelProviderMetadata } from "./ModelContent.js";
import { MODEL_PROTOCOL_VERSION } from "./ModelCall.js";

/** 标准模型完成原因。 */
export type ModelFinishReason =
  | "stop"
  | "length"
  | "tool_call"
  | "content_filter"
  | "cancelled"
  | "error"
  | "unknown";

/** 单次模型执行产生的标准流事件。 */
export type ModelStreamEvent =
  | { type: "model_start"; request_id: string; model_id: string }
  | {
      /** 开始一个独立的正文段。 */
      type: "text_start";
      /** 后续增量与结束事件必须引用同一段标识。 */
      content_id: string;
      /** 仅来自供应商明确标记的助手最终回答；缺省正文无公开语义。 */
      phase?: "final_answer";
    }
  | { type: "text_delta"; content_id: string; delta: string }
  | { type: "text_finish"; content_id: string }
  | { type: "reasoning_start"; content_id: string }
  | { type: "reasoning_delta"; content_id: string; delta: string }
  | {
      /** reasoning 内容的结束事件。 */
      type: "reasoning_finish";
      /** 对应开始事件的稳定内容 ID。 */
      content_id: string;
      /** 上游 thinking 签名，供后续上下文续接。 */
      signature?: string;
      /** 包含 opaque 数据的完整协议专属续接内容。 */
      provider_metadata?: ModelProviderMetadata;
    }
  | {
      type: "tool_call_start";
      content_id: string;
      tool_call_id: string;
      tool_name: string;
    }
  | { type: "tool_call_delta"; content_id: string; input_delta: string }
  | {
      type: "tool_call_finish";
      content_id: string;
      /** 已解析的工具输入；输入无效时固定为空对象。 */
      input: ModelJsonValue;
      /** 模型生成的工具输入无法解析时返回的稳定错误说明。 */
      input_error?: string;
      /** 工具 item 的协议专属身份与状态；后续请求必须保留。 */
      provider_metadata?: ModelProviderMetadata;
    }
  | { type: "model_usage"; usage: ModelUsage }
  | { type: "model_finish"; finish_reason: ModelFinishReason }
  | { type: "model_error"; error: ModelError };

/** Downtown SSE 中单个模型流事件的版本化信封。 */
export interface ModelStreamEnvelope {
  /** Downcity Model Protocol 版本。 */
  protocol_version: typeof MODEL_PROTOCOL_VERSION;
  /** 当前标准模型流事件。 */
  event: ModelStreamEvent;
}
