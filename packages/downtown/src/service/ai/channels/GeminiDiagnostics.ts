/** Gemini 安全诊断：固定字段形状、首帧/首内容耗时与计量，不记录正文/签名/参数/密钥。 */
import type { ModelFinishReason, ModelStreamEvent, ModelUsage } from "@downcity/type";

/** 单次流的有界统计；日志失败不得影响模型执行。 */
export class GeminiDiagnostics {
  private frame_count = 0;
  private first_frame_ms?: number;
  private first_content_ms?: number;
  private tool_count = 0;
  private usage?: ModelUsage;
  private finish_reason?: ModelFinishReason;
  private boundary?: "done" | "eof";
  private readonly shapes = new Set<string>();
  private ended = false;

  /** 计时从 transport 发请求前开始，包含等响应头的时间；不含凭据解析。 */
  constructor(private readonly request_id: string, private readonly started_at: number) {}

  /** 白名单路径不包含上游自由键名；未知字段由 codec 处理。 */
  observe_frame(data: string): void {
    this.frame_count++;
    this.first_frame_ms ??= Date.now() - this.started_at;
    try {
      const event = JSON.parse(data);
      for (const key of ["candidates", "usageMetadata", "promptFeedback", "error"]) {
        if (!Object.hasOwn(event, key)) continue;
        const value = event[key];
        this.shapes.add(`${key}:${value === null ? "null" : Array.isArray(value) ? "array" : typeof value}`);
      }
    } catch { /* codec 负责协议错误。 */ }
  }

  /** 只读取事件类型和标准 usage，不读取任何展示/参数数据。 */
  accept(event: ModelStreamEvent): void {
    if (["text_delta", "reasoning_delta", "tool_call_start"].includes(event.type)) this.first_content_ms ??= Date.now() - this.started_at;
    if (event.type === "tool_call_start") this.tool_count++;
    if (event.type === "model_usage") this.usage = event.usage;
  }

  mark_finish(reason: ModelFinishReason): void { this.finish_reason = reason; }
  mark_boundary(boundary: "done" | "eof"): void { this.boundary = boundary; }

  /** 固定终态分类来自 transport；不接收异常正文。 */
  finish(phase: string, error_code?: string): void {
    if (this.ended) return;
    this.ended = true;
    try {
      console.info("model_stream.upstream", { provider_protocol: "google_gemini", request_id: this.request_id, phase,
        elapsed_ms: Date.now() - this.started_at, frame_count: this.frame_count, first_frame_ms: this.first_frame_ms,
        first_content_ms: this.first_content_ms, field_shapes: [...this.shapes], tool_count: this.tool_count,
        usage: this.usage, finish_reason: this.finish_reason, boundary: this.boundary, ...(error_code ? { error_code } : {}) });
    } catch { /* 日志不可用不影响结果。 */ }
  }
}
