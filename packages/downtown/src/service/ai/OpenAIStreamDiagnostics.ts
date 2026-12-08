/**
 * OpenAI-compatible 上游流的安全诊断。
 * 每次打开、每 30 秒有输出时及结束时记录摘要，让平台日志关联请求。
 * 只记录白名单参数、计量和字段形状，不保存原始帧或请求正文。
 */
import type { ModelStreamEvent, ModelFinishReason, ModelUsage } from "@downcity/type";
import type { OpenAIStreamIdentity, OpenAIToolStreamSummary, OpenAIStreamEndReason } from "../../types/OpenAIStreamDiagnostics.js";

/** 统一约束外部请求标识，拒绝正文、URL 查询与超长头部。 */
export function read_stream_request_id(value: string | null): string {
  return value && /^[A-Za-z0-9_.:/-]{1,128}$/.test(value) ? value : `req_${crypto.randomUUID()}`;
}

/** 单一流生命周期拥有统计；结束后停止记录。 */
export class OpenAIStreamDiagnostics {
  private readonly started_at = Date.now();
  private last_report_at = this.started_at;
  private event_count = 0;
  private delta_count = 0;
  private input_bytes = 0;
  private usage_received = false;
  private usage?: ModelUsage;
  private frame_count = 0;
  private readonly field_shapes = new Set<string>();
  private readonly unknown_field_locations = new Set<string>();
  private shapes_truncated = false;
  private last_event_type?: ModelStreamEvent["type"];
  private done_at_ms?: number;
  private eof_at_ms?: number;
  private finish_at_ms?: number;
  private finish_reason?: ModelFinishReason;
  private ended = false;
  private readonly encoder = new TextEncoder();
  private readonly tools = new Map<string, OpenAIToolStreamSummary>();

  constructor(
    private readonly identity: OpenAIStreamIdentity,
    private readonly reasoning_effort_sent = false,
  ) {
    this.report("opened");
  }

  /**
   * 只保存固定协议路径及值的形状，最多 96 项；未知键仅记录所在固定路径。
   * 不保存响应 ID、自由字段名、字段值或原始帧；诊断解析失败不改变主协议处理。
   */
  observe_frame(data: string): void {
    if (this.ended || data === "[DONE]") return;
    this.frame_count += 1;
    try {
      const value: unknown = JSON.parse(data);
      const inspect = (item: unknown, path: string, fields: readonly string[]): void => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return;
        const record = item as Record<string, unknown>;
        if (Object.keys(record).some(key => !fields.includes(key))) this.unknown_field_locations.add(path);
        for (const key of fields) {
          if (!Object.hasOwn(record, key)) continue;
          const field = record[key];
          const shape = field === null ? "null" : Array.isArray(field) ? (field.length ? "array_nonempty" : "array_empty")
            : typeof field === "string" ? (field.length ? "string_nonempty" : "string_empty") : typeof field;
          const entry = `${path}.${key}:${shape}`;
          if (this.field_shapes.size < 96) this.field_shapes.add(entry);
          else if (!this.field_shapes.has(entry)) this.shapes_truncated = true;
        }
      };
      const root = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
      inspect(root, "root", ["id", "object", "created", "model", "choices", "usage", "error", "system_fingerprint", "service_tier", "output", "candidates"]);
      const choice = Array.isArray(root.choices) ? root.choices[0] : undefined;
      inspect(choice, "choice", ["index", "delta", "message", "text", "finish_reason", "logprobs"]);
      const choice_record = choice && typeof choice === "object" ? choice as Record<string, unknown> : {};
      const content_fields = ["role", "content", "reasoning_content", "reasoning", "thinking", "parts", "tool_calls", "function_call", "refusal", "audio", "reasoning_details"];
      inspect(choice_record.delta, "delta", content_fields);
      inspect(choice_record.message, "message", content_fields);
      inspect(root.usage, "usage", ["prompt_tokens", "completion_tokens", "total_tokens", "prompt_tokens_details", "completion_tokens_details"]);
      const usage_record = root.usage && typeof root.usage === "object" ? root.usage as Record<string, unknown> : {};
      inspect(usage_record.completion_tokens_details, "usage.completion_tokens_details", ["reasoning_tokens", "audio_tokens", "accepted_prediction_tokens", "rejected_prediction_tokens"]);
    } catch { /* 仅主 codec 决定无效帧是否失败。 */ }
  }

  /** 只累计实际发出的标准事件；工具明细最多保留 16 项，整体计数不截断。 */
  accept(event: ModelStreamEvent): void {
    if (this.ended) return;
    this.event_count += 1;
    this.last_event_type = event.type;
    if (event.type === "model_usage") {
      this.usage_received = true;
      this.usage = event.usage;
    }
    if (event.type === "tool_call_start" && this.tools.size < 16) {
      this.tools.set(event.content_id, { content_id: event.content_id,
        tool_name: /^[A-Za-z0-9_.:-]{1,128}$/.test(event.tool_name) ? event.tool_name : "unknown",
        delta_count: 0, input_bytes: 0 });
    }
    if (event.type === "tool_call_delta") {
      const bytes = this.encoder.encode(event.input_delta).byteLength;
      this.delta_count += 1;
      this.input_bytes += bytes;
      const tool = this.tools.get(event.content_id);
      if (tool) { tool.delta_count += 1; tool.input_bytes += bytes; }
    }
    if (Date.now() - this.last_report_at >= 30_000) this.report("progress");
  }

  /** finish_reason 不结束流，仍等待供应商的尾部 usage 和 DONE。 */
  mark_finish(reason: ModelFinishReason): void {
    this.finish_at_ms ??= Date.now() - this.started_at;
    this.finish_reason = reason;
  }

  /** DONE 和 HTTP EOF 分别记录，避免把两种边界混为一谈。 */
  mark_boundary(boundary: "done" | "eof"): void {
    if (boundary === "done") this.done_at_ms ??= Date.now() - this.started_at;
    else this.eof_at_ms ??= Date.now() - this.started_at;
  }

  /** 结束摘要幂等，不输出异常原文；error_code 必须来自内部稳定分类。 */
  finish(reason: OpenAIStreamEndReason, error_code?: string): void {
    if (this.ended) return;
    this.ended = true;
    this.report(reason, error_code);
  }

  /** 日志失败不影响已确定的模型结果。 */
  private report(phase: string, error_code?: string): void {
    this.last_report_at = Date.now();
    try {
      console.info("model_stream.upstream", {
        ...this.identity, phase, elapsed_ms: this.last_report_at - this.started_at,
        event_count: this.event_count, last_event_type: this.last_event_type, usage_received: this.usage_received,
        ...(this.usage ? { usage: this.usage } : {}),
        reasoning_effort_sent: this.reasoning_effort_sent,
        frame_count: this.frame_count, field_shapes: [...this.field_shapes],
        unknown_field_locations: [...this.unknown_field_locations], shapes_truncated: this.shapes_truncated,
        tool_delta_count: this.delta_count, tool_input_bytes: this.input_bytes,
        finish_reason: this.finish_reason, finish_at_ms: this.finish_at_ms,
        done_at_ms: this.done_at_ms, eof_at_ms: this.eof_at_ms,
        ...(error_code ? { error_code } : {}), tools: [...this.tools.values()],
      });
    } catch { /* 诊断端不可用不得覆盖真实执行结果。 */ }
  }
}
