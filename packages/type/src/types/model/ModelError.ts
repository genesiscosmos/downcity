/**
 * Downcity 模型错误协议模块。
 *
 * 错误保留稳定分类与经过凭据脱敏、纯文本归一化和限长的展示说明；不传递完整响应正文。
 */

import type { ModelTimeoutPhase } from "./ModelStreamPolicy.js";

/** Downcity 稳定模型错误代码。 */
export type ModelErrorCode =
  | "invalid_request"
  | "authentication_failed"
  | "permission_denied"
  | "model_unavailable"
  | "rate_limited"
  | "context_length_exceeded"
  | "content_rejected"
  | "provider_timeout"
  | "provider_error"
  | "transport_error"
  | "cancelled"
  | "internal_error";

/** 可跨进程传输的标准模型错误。 */
export interface ModelError {
  /** Downcity 稳定错误代码。 */
  code: ModelErrorCode;
  /** 可安全展示给调用方的错误说明。 */
  message: string;
  /** 错误说明的产生边界：供应商、Channel、本地 Downtown 客户端或 Agent。 */
  error_source?: "upstream" | "channel" | "downtown" | "agent";
  /** 本地错误发生阶段；与 timeout_phase 的超时策略独立。 */
  error_phase?: "connect" | "read" | "decode" | "validate";
  /** 是否建议自动重试；手动再次请求不受此标志限制，调用方仍须校验输入、停止和响应提交边界。 */
  retryable: boolean;
  /** 可选上游 HTTP 状态码。 */
  status_code?: number;
  /** 超时所属阶段，恢复总预算耗尽与用户取消保持独立分类。 */
  timeout_phase?: ModelTimeoutPhase;
  /** Agent 步骤时限的具体原因：单次调用、重试流程累计到期，或剩余时间不足以遵守重试等待；仅 recovery_budget 使用。 */
  step_timeout_reason?: "single_attempt" | "retry_attempts" | "retry_wait";
  /** 实际配置的步骤墙钟时限，单位毫秒，范围 1..2147483647；与合法 step_timeout_reason 成对传递。 */
  timeout_ms?: number;
  /** 服务端建议的下一次尝试 Unix 毫秒时间，跨层传递时不得重新开始计时。 */
  retry_at_ms?: number;
  /** model_start 的流关联 ID；可能由本地生成，不代表供应商确认的请求 ID。 */
  request_id?: string;
  /** 可选上游请求 ID。 */
  provider_request_id?: string;
  /** 上游结构化错误码；只允许有限长度的协议标识，不包含原始正文。 */
  provider_error_code?: string;
  /** 被拒绝的请求参数路径；不包含参数值。 */
  provider_error_param?: string;
  /** 经过白名单归一化的原因摘要，不复用供应商原始描述。 */
  provider_error_reason?: string;
}

/** 上游或宿主未提供有效说明时使用的系统文案。 */
const MODEL_ERROR_MESSAGES: Record<ModelErrorCode, string> = {
  invalid_request: "Model request rejected",
  authentication_failed: "Model authentication failed", permission_denied: "Model permission denied",
  model_unavailable: "Model unavailable", rate_limited: "Model rate limit exceeded",
  context_length_exceeded: "Model context length exceeded", content_rejected: "Model content rejected",
  provider_timeout: "Model provider timed out", provider_error: "Model provider failed",
  transport_error: "Model transport failed", cancelled: "Model request cancelled", internal_error: "Model execution failed",
};

/** 可公开传输的原因摘要白名单；未知原因只保留错误分类。 */
const PROVIDER_ERROR_REASONS = new Set([
  "Unsupported request parameter", "Invalid tool schema", "Invalid tool message sequence",
  "Request body too large", "Upstream temporarily unavailable", "Upstream rate limit exceeded",
]);

/** 从协议对象读取稳定分类；只保留白名单字段和有限长度的请求标识。 */
export function read_model_error(value: unknown): ModelError | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.code !== "string" || !Object.hasOwn(MODEL_ERROR_MESSAGES, record.code)) return undefined;
  const code = record.code as ModelErrorCode;
  const status_code = Number.isInteger(record.status_code) && Number(record.status_code) >= 400 && Number(record.status_code) <= 599
    ? Number(record.status_code) : undefined;
  const request_id = typeof record.request_id === "string" && /^[A-Za-z0-9_.:/-]{1,128}$/.test(record.request_id)
    ? record.request_id : undefined;
  const provider_request_id = typeof record.provider_request_id === "string" && /^[A-Za-z0-9_.:/-]{1,128}$/.test(record.provider_request_id)
    ? record.provider_request_id : undefined;
  const provider_error_code = typeof record.provider_error_code === "string" && /^(?:[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}|-[0-9]{1,127})$/u.test(record.provider_error_code)
    ? record.provider_error_code : undefined;
  const error_source = ["upstream", "channel", "downtown", "agent"].includes(String(record.error_source))
    ? record.error_source as ModelError["error_source"] : undefined;
  const error_phase = ["connect", "read", "decode", "validate"].includes(String(record.error_phase))
    ? record.error_phase as ModelError["error_phase"] : undefined;
  const provider_error_param = read_error_identifier(record.provider_error_param);
  const provider_error_reason = typeof record.provider_error_reason === "string" && PROVIDER_ERROR_REASONS.has(record.provider_error_reason)
    ? record.provider_error_reason : undefined;
  const timeout_phase = code === "provider_timeout" && ["connect", "first_output", "idle", "total", "recovery_budget"].includes(String(record.timeout_phase))
    ? record.timeout_phase as ModelTimeoutPhase : undefined;
  const retry_at_ms = Number.isSafeInteger(record.retry_at_ms) && Number(record.retry_at_ms) >= 0
    ? Number(record.retry_at_ms) : undefined;
  // 原因与时长必须成对校验；不信任跨边界传入的自由文本，也不接受其他阶段附带的步骤字段。
  const step_timeout_reason = timeout_phase === "recovery_budget"
    && (record.step_timeout_reason === "single_attempt" || record.step_timeout_reason === "retry_attempts" || record.step_timeout_reason === "retry_wait")
    && Number.isSafeInteger(record.timeout_ms) && Number(record.timeout_ms) >= 1 && Number(record.timeout_ms) <= 2_147_483_647
    ? record.step_timeout_reason : undefined;
  const timeout_ms = step_timeout_reason ? Number(record.timeout_ms) : undefined;
  const default_message = step_timeout_reason === "single_attempt"
    ? `Model step time limit reached (${timeout_ms} ms) during a single model call`
    : step_timeout_reason === "retry_attempts"
      ? `Model step time limit reached (${timeout_ms} ms) across model attempts and retry waits`
      : step_timeout_reason === "retry_wait"
        ? `Model step time limit (${timeout_ms} ms) cannot accommodate the required retry wait`
        : timeout_phase === "recovery_budget" ? "Model step time limit reached" : MODEL_ERROR_MESSAGES[code];
  const message = read_error_message(record.message) ?? default_message;
  return { code, message,
    ...(error_source ? { error_source } : {}), ...(error_phase ? { error_phase } : {}),
    ...(timeout_phase ? { timeout_phase } : {}), ...(retry_at_ms !== undefined ? { retry_at_ms } : {}),
    ...(step_timeout_reason ? { step_timeout_reason, timeout_ms } : {}),
    retryable: timeout_phase !== "recovery_budget"
      && (code === "rate_limited" || code === "transport_error" || code === "provider_error" || code === "provider_timeout") && record.retryable === true,
    ...(timeout_phase === "recovery_budget" ? { status_code: 504 } : status_code ? { status_code } : {}),
    ...(request_id ? { request_id } : {}),
    ...(provider_request_id ? { provider_request_id } : {}),
    ...(provider_error_code ? { provider_error_code } : {}),
    ...(provider_error_param ? { provider_error_param } : {}),
    ...(provider_error_reason ? { provider_error_reason } : {}) };
}

/** 展示说明统一为至多 2048 字符的纯文本；已知实际凭据由 Provider 边界先行替换。 */
function read_error_message(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const message = value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, "")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/giu, "$1 [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]+/gu, "[redacted]")
    .replace(/(["']?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/giu, "$1[redacted]")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/gu, " ").trim().slice(0, 2048).trim();
  return message || undefined;
}

/** 只接收结构化错误码和参数路径；拒绝自由文本、URL 和超长内容。 */
function read_error_identifier(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.\[\]-]{0,95}$/.test(value) ? value : undefined;
}
