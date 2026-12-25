/**
 * 最终请求的文本与原生图片分别估算，不修改实际发送载荷。
 * 按独立 JSON 值累计字符及编码串统计，避免拼接、扫描完整上下文；JSON 标点隔开编码串，
 * 最后统一取整，并按原顺序累加编码串余量，保持 ContextTokenBudget 的估算结果。
 * 跨请求只缓存不可变的序列化字符串，采用有界 LRU；对象缓存仅存在于一次同步计量中，
 * 因而消息、工具 schema 原地修改和重试 call 都会重新读取，不依赖对象不可变约定。
 */
import type { ModelCall, ModelContent, ModelMessage, ModelToolResultPart, SessionContextSourceEstimate } from "@downcity/type";
import { estimate_image_tokens, read_image_dimensions, image_header_bytes, type ImageDimensions } from "@downcity/type/workspace";
import type { RequestTokenEstimate } from "@/types/model/RequestTokenEstimate.js";

/** 独立 JSON 值的统计；保留编码串顺序，避免浮点累加和逐片段取整改变预算。 */
type JsonTokenSummary = {
  /** ASCII UTF-16 码元数，最终按每三个码元一个 token 计费。 */
  ascii_count: number;
  /** 非 ASCII UTF-16 码元数，包含代理对的两个码元。 */
  other_count: number;
  /** 按原文本顺序记录连续编码串长度，匹配原估算器的 256 字符阈值。 */
  encoded_lengths: number[];
};

/** 一次同步测量中复用的消息投影，不跨越可能修改输入的异步边界。 */
type MessageMeasurement = {
  /** 原始协议消息的完整 JSON，用于实际请求字节及固定 system 预算。 */
  raw_json: string;
  /** 仅替换原生图片来源的 JSON，其余业务数据保持原样。 */
  projected_json: string;
  /** 当前消息中原生图片的启发式预算和媒体编码字节数。 */
  totals: Omit<RequestTokenEstimate, "text_estimated_tokens">;
};

/** 缓存上限同时约束条目数与 UTF-16 码元数，避免长期保留完整会话。 */
const MAX_CACHED_CHARACTERS = 2 * 1024 * 1024;
const MAX_CACHED_VALUES = 256;
const json_summaries = new Map<string, JsonTokenSummary>();
let cached_characters = 0;

/** 字符串值不可变；以实际 JSON 为键，自然检测消息及 schema 的原地变化。 */
function summarize_json(serialized: string): JsonTokenSummary {
  const cached = json_summaries.get(serialized);
  if (cached) {
    json_summaries.delete(serialized);
    json_summaries.set(serialized, cached);
    return cached;
  }
  let ascii_count = 0;
  for (let index = 0; index < serialized.length; index++) {
    if (serialized.charCodeAt(index) <= 0x7f) ascii_count++;
  }
  const summary: JsonTokenSummary = { ascii_count, other_count: serialized.length - ascii_count,
    encoded_lengths: Array.from(serialized.matchAll(/[A-Za-z0-9+/_=\-]{256,}/g), match => match[0].length) };
  if (serialized.length <= MAX_CACHED_CHARACTERS) {
    while (json_summaries.size >= MAX_CACHED_VALUES || cached_characters + serialized.length > MAX_CACHED_CHARACTERS) {
      const oldest = json_summaries.keys().next().value!;
      cached_characters -= oldest.length;
      json_summaries.delete(oldest);
    }
    json_summaries.set(serialized, summary);
    cached_characters += serialized.length;
  }
  return summary;
}

/** JSON 片段之间均有标点边界；仅在完整逻辑值累计完后取整一次。 */
class JsonTokenCounter {
  private ascii_count = 0;
  private other_count = 0;
  private encoded_extra = 0;

  /** 按序累计独立 JSON 值或标点；编码串不可跨越这些边界。 */
  add(serialized: string): void {
    const summary = summarize_json(serialized);
    this.ascii_count += summary.ascii_count;
    this.other_count += summary.other_count;
    for (const length of summary.encoded_lengths) this.encoded_extra += length * 2 / 3;
  }

  /** 完整值的保守 token 估算，与原同步字符估算器保持一致。 */
  tokens(): number {
    return Math.ceil(this.ascii_count / 3 + this.other_count + this.encoded_extra);
  }
}

/** 全量与增量输入共同使用的每条协议消息预留。 */
const MESSAGE_OVERHEAD = 16;

/**
 * 单次同步请求计量器。复用请求、最大消息及固定开销使用的消息 JSON，
 * 保留完整 call 的属性顺序和可选参数；实例不得跨输入修改或 await 复用。
 */
export class RequestTokenMeasurement {
  private messages = new WeakMap<ModelMessage, MessageMeasurement>();

  /** 前缀校验必须使用原始协议 JSON，不能用图片投影后的文本代替。 */
  message_json(message: ModelMessage): string {
    return this.read_message(message).raw_json;
  }

  /** 已验证前缀之后的完整消息，含分隔符、逐消息开销与原生图片。 */
  estimate_append(messages: readonly ModelMessage[]): number {
    const counter = new JsonTokenCounter();
    let images = 0;
    for (const message of messages) {
      const measured = this.read_message(message);
      counter.add(",");
      counter.add(measured.projected_json);
      images += measured.totals.image_estimated_tokens;
    }
    return counter.tokens() + messages.length * MESSAGE_OVERHEAD + images;
  }

  /** 一条消息只序列化一次；没有原生图片时直接复用原始 JSON。 */
  private read_message(message: ModelMessage): MessageMeasurement {
    const cached = this.messages.get(message);
    if (cached) return cached;
    const totals = { image_estimated_tokens: 0, image_count: 0, media_encoded_bytes: 0 };
    const projected = project_message(message, totals);
    const raw_json = JSON.stringify(message);
    const result = { raw_json, projected_json: totals.image_count ? JSON.stringify(projected) : raw_json, totals };
    this.messages.set(message, result);
    return result;
  }

  /**
   * 按 call 实际键顺序累计请求 JSON；原始字节和图片投影预算共用消息计量。
   * tools、输出限制及重试参数全部来自 call，固定预算仍使用原始 system/tool JSON。
   */
  measure_call(call: ModelCall) {
    const counter = new JsonTokenCounter();
    const totals = { image_estimated_tokens: 0, image_count: 0, media_encoded_bytes: 0 };
    let request_bytes = 2;
    counter.add("{");
    let field_count = 0;
    let tools_json: string | undefined;
    for (const [key, value] of Object.entries(call)) {
      const serialized = key === "messages" ? undefined : JSON.stringify(value);
      if (key !== "messages" && serialized === undefined) continue;
      const prefix = `${field_count++ ? "," : ""}${JSON.stringify(key)}:`;
      request_bytes += Buffer.byteLength(prefix);
      counter.add(prefix);
      if (key === "messages") {
        counter.add("[");
        request_bytes += 2 + Math.max(0, call.messages.length - 1);
        for (const [index, message] of call.messages.entries()) {
          if (index) counter.add(",");
          const measured = this.read_message(message);
          counter.add(measured.projected_json);
          request_bytes += Buffer.byteLength(measured.raw_json);
          totals.image_count += measured.totals.image_count;
          totals.media_encoded_bytes += measured.totals.media_encoded_bytes;
          totals.image_estimated_tokens = Math.min(Number.MAX_SAFE_INTEGER,
            totals.image_estimated_tokens + measured.totals.image_estimated_tokens);
        }
        counter.add("]");
      } else {
        counter.add(serialized!);
        request_bytes += Buffer.byteLength(serialized!);
        if (key === "tools") tools_json = serialized;
      }
    }
    counter.add("}");
    const fixed_counter = new JsonTokenCounter();
    fixed_counter.add('{"messages":[');
    let system_count = 0;
    for (const message of call.messages) {
      if (message.role !== "system") continue;
      if (system_count++) fixed_counter.add(",");
      fixed_counter.add(this.read_message(message).raw_json);
    }
    fixed_counter.add("]");
    if (tools_json !== undefined) {
      fixed_counter.add(',"tools":');
      fixed_counter.add(tools_json);
    }
    fixed_counter.add("}");
    return { token_estimate: { ...totals, text_estimated_tokens: counter.tokens() + call.messages.length * MESSAGE_OVERHEAD },
      request_bytes, fixed_tokens: fixed_counter.tokens() + system_count * MESSAGE_OVERHEAD };
  }

  /**
   * 最终语义输入按互斥来源累计，沿用同一字符计数器及图片尺寸规则。
   * 消息结构与固定消息预算归 other；采样设置和输出上限不是输入来源。
   * 工具结果只检查协议允许的 content 层，业务 JSON 内的 file/type 字段不算媒体。
   */
  estimate_sources(call: ModelCall): SessionContextSourceEstimate {
    const counters = {
      system: new JsonTokenCounter(), tool_definitions: new JsonTokenCounter(),
      conversation: new JsonTokenCounter(), tool_calls: new JsonTokenCounter(),
      tool_results: new JsonTokenCounter(), attachments: new JsonTokenCounter(), other: new JsonTokenCounter(),
    };
    const media = { image_estimated_tokens: 0, image_count: 0, media_encoded_bytes: 0 };
    counters.other.add('{"messages":[]}');
    if (call.messages.length > 1) counters.other.add(",".repeat(call.messages.length - 1));
    for (const message of call.messages) {
      counters.other.add(JSON.stringify({ ...message, content: [] }));
      if (message.content.length > 1) counters.other.add(",".repeat(message.content.length - 1));
      for (const part of message.content) {
        if (part.type === "file") {
          counters.attachments.add(JSON.stringify(project_media(part, media)));
        } else if (part.type === "tool_result") {
          counters.tool_results.add(JSON.stringify({ ...part, content: [] }));
          if (part.content.length > 1) counters.tool_results.add(",".repeat(part.content.length - 1));
          for (const item of part.content) {
            if (item.type === "file") counters.attachments.add(JSON.stringify(project_media(item, media)));
            else counters.tool_results.add(JSON.stringify(item));
          }
        } else if (part.type === "tool_call") {
          counters.tool_calls.add(JSON.stringify(part));
        } else {
          counters[message.role === "system" ? "system" : "conversation"].add(JSON.stringify(part));
        }
      }
    }
    if (call.tools !== undefined) {
      counters.other.add(',"tools":[]');
      if (call.tools.length > 1) counters.other.add(",".repeat(call.tools.length - 1));
      for (const tool of call.tools) counters.tool_definitions.add(JSON.stringify(tool));
    }
    // 输出 schema 会进入模型约束；不把温度、seed、max_output_tokens 等配置 JSON 视为输入。
    if (call.response_format?.type === "json_schema") counters.other.add(JSON.stringify(call.response_format));
    const values = {
      system: counters.system.tokens(), tool_definitions: counters.tool_definitions.tokens(),
      conversation: counters.conversation.tokens(), tool_calls: counters.tool_calls.tokens(),
      tool_results: counters.tool_results.tokens(), attachments: counters.attachments.tokens() + media.image_estimated_tokens,
      other: counters.other.tokens() + call.messages.length * MESSAGE_OVERHEAD,
    };
    return { method: "request_token_estimate", ...values,
      total_tokens: Object.values(values).reduce((total, value) => total + value, 0) };
  }

  /** 最大输入项定位复用请求阶段的消息 JSON 与图片识别结果。 */
  estimate_message(message: ModelMessage): number {
    const measured = this.read_message(message);
    const counter = new JsonTokenCounter();
    counter.add(measured.projected_json);
    return counter.tokens() + measured.totals.image_estimated_tokens;
  }
}

/** 最终调用的预算计量；不将启发式 token 数作为 Provider usage。 */
export function estimate_request_tokens(call: ModelCall): RequestTokenEstimate {
  return new RequestTokenMeasurement().measure_call(call).token_estimate;
}

/** 请求发送前冻结来源估算；只归因实际 ModelCall，不读取当前配置或磁盘附件。 */
export function estimate_request_sources(call: ModelCall): SessionContextSourceEstimate {
  return new RequestTokenMeasurement().estimate_sources(call);
}

/** 最大输入项定位使用与完整请求相同的图片投影和估算。 */
export function estimate_message_tokens(message: ModelMessage): number {
  return new RequestTokenMeasurement().estimate_message(message);
}

/** 工具调用参数与结果 JSON 保持原样，不能递归按字段名猜测图片。 */
export function estimate_content_tokens(part: ModelContent): number {
  const totals = { image_estimated_tokens: 0, image_count: 0, media_encoded_bytes: 0 };
  const projected = project_content(part, totals);
  const counter = new JsonTokenCounter();
  counter.add(JSON.stringify(projected));
  return counter.tokens() + totals.image_estimated_tokens;
}

/** 投影标准消息内容，避免把业务 JSON 中的 type:file 当成原生文件。 */
function project_message(message: ModelMessage, totals: Omit<RequestTokenEstimate, "text_estimated_tokens">): ModelMessage {
  return { ...message, content: message.content.map(part => project_content(part, totals)) };
}

/** 只有明确工具结果协议允许继续检查下一层内容。 */
function project_content(part: ModelContent, totals: Omit<RequestTokenEstimate, "text_estimated_tokens">): ModelContent {
  if (part.type === "tool_result") return { ...part, content: part.content.map(item => project_media(item, totals)) };
  return project_media(part, totals);
}

/** 将图片源替换为固定大小估算占位符，二进制大小继续单独计量。 */
function project_media<T extends ModelContent | ModelToolResultPart>(part: T, totals: Omit<RequestTokenEstimate, "text_estimated_tokens">): T {
  if (part.type !== "file") return part;
  if (part.source.type === "base64") totals.media_encoded_bytes += Buffer.byteLength(part.source.data);
  if (!part.media_type.toLowerCase().startsWith("image/")) return part;
  let dimensions: ImageDimensions | undefined;
  if (part.source.type === "base64") {
    // Base64 只解码头部，不对每次估算反复分配整个图片。
    const encoded_header = part.source.data.slice(0, Math.ceil(image_header_bytes / 3) * 4);
    dimensions = read_image_dimensions(Buffer.from(encoded_header, "base64"));
  }
  totals.image_count++;
  totals.image_estimated_tokens = Math.min(Number.MAX_SAFE_INTEGER,
    totals.image_estimated_tokens + estimate_image_tokens(dimensions));
  return { ...part, source: { type: "base64", data: "<image payload measured separately>" } };
}
