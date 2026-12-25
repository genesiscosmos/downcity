/**
 * 普通请求、保留原话与摘要共用的文本计量。按片段累计，在完整值上取整。
 * 只有普通请求的独立 JSON 片段可复用有界缓存，摘要全文不进入缓存。
 */
/** 独立 JSON 值的统计；保留编码串顺序，避免浮点累加和逐片段取整改变预算。 */
type JsonTokenSummary = {
  /** ASCII UTF-16 码元数，最终按每三个码元一个 token 计费。 */
  ascii_count: number;
  /** 非 ASCII UTF-16 码元数，包含代理对的两个码元。 */
  other_count: number;
  /** 按原文本顺序记录连续编码串长度，匹配原估算器的 256 字符阈值。 */
  encoded_lengths: number[];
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
  const summary = scan_text(serialized);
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
export class JsonTokenCounter {
  private ascii_count = 0;
  private other_count = 0;
  private encoded_extra = 0;

  /** 按序累计独立 JSON 值或标点；编码串不可跨越这些边界。 */
  add(serialized: string): void {
    this.accumulate(summarize_json(serialized));
  }

  /** 摘要或保留原话直接扫描，不把整段历史放入 JSON 缓存。 */
  add_text(text: string): void {
    this.accumulate(scan_text(text));
  }

  private accumulate(summary: JsonTokenSummary): void {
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
export const MESSAGE_OVERHEAD = 16;

function scan_text(serialized: string): JsonTokenSummary {
  let ascii_count = 0;
  for (let index = 0; index < serialized.length; index++) {
    if (serialized.charCodeAt(index) <= 0x7f) ascii_count++;
  }
  return { ascii_count, other_count: serialized.length - ascii_count,
    encoded_lengths: Array.from(serialized.matchAll(/[A-Za-z0-9+/_=\-]{256,}/g), match => match[0].length) };
}

/** 估算单段文本的输入规模，长编码串按高密度内容计费。 */
export function estimate_context_tokens(text: string): number {
  const counter = new JsonTokenCounter();
  counter.add_text(text);
  return counter.tokens();
}
