/** Gemini codec 私有状态；原始 parts 与领域工具身份分离，不导出公共 API。 */
import type { ModelJsonValue } from "@downcity/type";

/** 有序原生 part；保留未知键的做法会掩盖语义，codec 只接受声明字段。 */
export interface GeminiPart {
  /** 普通或 thought 文本；空串也是必须保留的 part。 */
  text?: string;
  /** 该文本是否为允许展示的思考摘要。 */
  thought?: boolean;
  /** 不透明签名，可位于普通 text、空 text 或独立尾 part。 */
  thoughtSignature?: string;
  /** 原生完整结构化函数调用，不接受字符串 JSON 增量扩展。 */
  functionCall?: GeminiFunctionCall;
}

/** REST streamGenerateContent 的结构化函数调用。 */
export interface GeminiFunctionCall {
  /** 上游身份；不能作为 Downcity 上下文唯一身份。 */
  id?: string;
  /** 完整工具名，必须与本次声明工具一致。 */
  name: string;
  /** 完整参数对象；缺省时是空对象，不能把字符串当作分片猜测。 */
  args?: Record<string, ModelJsonValue>;
}

/** 内部工具状态，EOF 前不发可执行完成事件。 */
export interface GeminiToolState {
  /** 当前响应内的稳定 content 标识。 */
  content_id: string;
  /** crypto UUID 保证跨响应上下文唯一的 Downcity 工具标识。 */
  tool_call_id: string;
  /** 原始有序 part 的下标，用于校验与回放。 */
  part_index: number;
  /** 原始函数内容，包括可选的上游 ID。 */
  call: GeminiFunctionCall;
}

/** 请求轮次；连续同角色消息只拼接 parts，不修改 part 内部边界。 */
export interface GeminiTurn {
  /** Gemini 轮次角色，system 单独通过 systemInstruction 发送。 */
  role: "model" | "user";
  /** 当前轮次按出现顺序排列的原生请求 parts。 */
  parts: Record<string, unknown>[];
}

/** 请求历史中由 Downcity ID 索引的原生工具身份。 */
export interface GeminiToolIdentity {
  /** 调用时的完整名称，用于校验结果名称。 */
  name: string;
  /** 上游确实报告过的 ID；缺省时 functionResponse 也不发送 ID。 */
  upstream_id?: string;
}
