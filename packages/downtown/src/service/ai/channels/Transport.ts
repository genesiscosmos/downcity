/**
 * 标准 Channel 的连接边界：完整 root、单次认证解析、安全错误及 SSE framing。
 * HTTPS 使用平台 fetch 且拒绝重定向。明文回环仅在 Node 专用直连实现中开放；
 * 动态载入是平台隔离边界，通用入口不会静态依赖 node:http 或 node:net。
 */
import type { AIChannelStreamInput, AIChannelStreamResult } from "../../../types/AI.js";
import type { StandardAIChannelOptions } from "../../../types/StandardAIChannel.js";
import type { EmitModelEvent, StandardAIStreamState } from "../../../types/StandardAIProtocol.js";
import { create_upstream_model_error } from "../UpstreamModelError.js";
import type { ModelStreamEvent, ModelError } from "@downcity/type";
import { read_sse_frames } from "./SSE.js";
import { ModelStreamValidator, read_model_error } from "@downcity/type";
import { stream_error } from "./Codec.js";
import { OpenAIStreamDiagnostics } from "../OpenAIStreamDiagnostics.js";
import { GeminiDiagnostics } from "./GeminiDiagnostics.js";

/** 保留实际说明与独立分类；已知凭据在限长前替换，只有缺少说明才使用默认文案。 */
function normalize_channel_error(
  error: unknown,
  api_key: string,
  error_phase: NonNullable<ModelError["error_phase"]>,
  provider_request_id?: string,
): ModelError {
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const candidate = record.model_error && typeof record.model_error === "object"
    ? record.model_error as Record<string, unknown> : {};
  const safe_message = (value: unknown): string | undefined => typeof value === "string" ? value.replaceAll(api_key, "[redacted]") : undefined;
  const safe_identifier = (value: unknown): unknown => typeof value === "string" && value.includes(api_key) ? undefined : value;
  const known = read_model_error({ ...candidate, message: safe_message(candidate.message),
    request_id: safe_identifier(candidate.request_id),
    provider_request_id: safe_identifier(candidate.provider_request_id),
    provider_error_code: safe_identifier(candidate.provider_error_code),
    provider_error_param: safe_identifier(candidate.provider_error_param),
  });
  const normalized = known ?? read_model_error({
    code: error_phase === "connect" || error_phase === "read" ? "transport_error" : "provider_error",
    message: safe_message(record.message ?? (typeof error === "string" ? error : undefined)), retryable: false,
  })!;
  const source = normalized.error_source ?? "channel";
  const phase = normalized.error_phase ?? error_phase;
  return read_model_error({ ...normalized, error_source: source,
    ...(source === "channel" ? { error_phase: phase, message: `[channel/${phase}] ${normalized.message}` } : {}),
    provider_request_id: normalized.provider_request_id ?? provider_request_id,
  })!;
}

const forbidden_headers = new Set(["authorization", "x-api-key", "x-goog-api-key", "anthropic-version", "host", "connection", "proxy-authorization", "proxy-connection", "content-length", "transfer-encoding", "content-type", "accept", "upgrade", "trailer", "te", "keep-alive", "cookie", "set-cookie"]);

/** 固定并校验连接选项；构造期间不发请求也不读环境变量。 */
export function validate_connection(options: StandardAIChannelOptions, default_url: string): StandardAIChannelOptions {
  if (typeof options.id !== "string" || !options.id.trim()) throw new Error("Channel id is required");
  const raw_url = options.base_url ?? default_url;
  // 原始路径先校验，拒绝 URL 构造器会吞掉的点段、反斜杠和编码分隔符。
  const path = /^https?:\/\/[^/?#]+(\/[^?#]*)?$/u.exec(raw_url)?.[1] ?? "";
  if (!/^https?:\/\//u.test(raw_url) || /[\\\s\u0000-\u001f\u007f]/u.test(raw_url)
    || /%(?:2e|2f|5c|25|0[0-9a-f]|1[0-9a-f]|7f)/iu.test(path) || path.split("/").some((part) => part === "." || part === "..")) throw new Error("Channel base_url contains an unsafe path");
  let url: URL;
  try { url = new URL(raw_url); } catch { throw new Error("Channel base_url must be a valid absolute API root"); }
  if (url.username || url.password || url.search || url.hash || /[?#]/u.test(raw_url)) throw new Error("Channel base_url must not contain credentials, query or fragment");
  if (url.protocol !== "https:") {
    // 必须在 URL 规范化之前拒绝 127.1、整数、十六进制及其它回环别名。
    const authority = /^http:\/\/([^/]+)(?:\/|$)/u.exec(raw_url)?.[1];
    if (!options.allow_loopback_http || url.protocol !== "http:" || !authority || !/^(?:127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/u.test(authority)) {
      throw new Error("Channel requires HTTPS; explicit loopback HTTP permits only 127.0.0.1 or [::1]");
    }
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(name) || forbidden_headers.has(name.toLowerCase()) || name.toLowerCase().startsWith("proxy-")) throw new Error("Channel header is reserved or invalid");
    if (typeof value !== "string" || /[\r\n\0]/u.test(value)) throw new Error("Channel header contains invalid characters");
    headers[name] = value;
  }
  if (typeof options.api_key !== "string" && typeof options.api_key !== "function") throw new Error("Channel api_key is required");
  return { ...options, base_url: url.href.replace(/\/+$/u, ""), headers: Object.freeze(headers) };
}

/** 在操作准备阶段固定凭据；有界解析且不发送上游请求，避免更新队列被无限占用。 */
export async function prepare_connection(input: AIChannelStreamInput, options: StandardAIChannelOptions): Promise<StandardAIChannelOptions> {
  input.abort_signal?.throwIfAborted();
  const signal = AbortSignal.any([AbortSignal.timeout(10_000), ...(input.abort_signal ? [input.abort_signal] : [])]);
  let on_abort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      on_abort = () => reject(new Error("Channel credential resolution cancelled or timed out"));
      signal.addEventListener("abort", on_abort, { once: true });
    });
    const resolved = typeof options.api_key === "function" ? options.api_key({ ...input, abort_signal: signal }) : options.api_key;
    const api_key = await Promise.race([Promise.resolve(resolved), cancelled]);
    if (typeof api_key !== "string" || !api_key.trim() || /[\r\n\0]/u.test(api_key)) throw new Error("Invalid credential");
    return { ...options, api_key };
  } catch { throw new Error("Channel credential resolution failed, cancelled or timed out"); }
  finally { if (on_abort) signal.removeEventListener("abort", on_abort); }
}

/** 发送一次上游调用；没有重试、协议猜测或认证降级。 */
export async function stream_standard_request(
  input: AIChannelStreamInput,
  options: StandardAIChannelOptions,
  path: string,
  protocol: string,
  body: Record<string, unknown>,
  state_factory: (emit: EmitModelEvent, api_key: string, request_id: string | undefined) => StandardAIStreamState,
  auth_mode: "api_key" | "goog_api_key" | "bearer" = "bearer",
  api_version?: string,
): Promise<AIChannelStreamResult> {
  input.abort_signal?.throwIfAborted();
  let api_key: string;
  try { api_key = typeof options.api_key === "function" ? await options.api_key(input) : options.api_key; }
  catch { throw new Error("Channel credential resolution failed"); }
  if (typeof api_key !== "string" || !api_key.trim() || /[\r\n\0]/u.test(api_key)) throw new Error("Channel credential is missing or invalid");
  input.abort_signal?.throwIfAborted();
  const abort_controller = new AbortController();
  const on_abort = (): void => abort_controller.abort(input.abort_signal?.reason);
  input.abort_signal?.addEventListener("abort", on_abort, { once: true });
  const cleanup = (): void => input.abort_signal?.removeEventListener("abort", on_abort);
  const url = `${options.base_url}${path}`;
  const headers = { ...options.headers, "content-type": "application/json", accept: "text/event-stream",
    ...(auth_mode === "api_key" ? { "x-api-key": api_key } : auth_mode === "goog_api_key" ? { "x-goog-api-key": api_key } : { authorization: `Bearer ${api_key}` }),
    ...(api_version ? { "anthropic-version": api_version } : {}) };
  let response: Response;
  const request_started_at = Date.now();
  try {
    const init: RequestInit = { method: "POST", headers, body: JSON.stringify(body), redirect: "error", signal: abort_controller.signal };
    if (options.fetch) response = await options.fetch(url, init);
    else if (url.startsWith("http:")) {
      const { loopback_fetch } = await import("../../../node/LoopbackFetch.js");
      response = await loopback_fetch(url, init);
    } else response = await globalThis.fetch(url, init);
  } catch (error) {
    cleanup(); abort_controller.abort();
    const model_error: ModelError = input.abort_signal?.aborted
      ? { code: "cancelled", message: "Model request cancelled", retryable: false }
      : normalize_channel_error(error, api_key, "connect");
    throw Object.assign(new Error(model_error.message), { model_error });
  }
  if (!response.ok || response.redirected) {
    try { throw await create_upstream_model_error(response, api_key); }
    finally { cleanup(); abort_controller.abort(); }
  }
  if (!response.body) {
    cleanup(); abort_controller.abort();
    const model_error = normalize_channel_error(new Error("Model upstream returned an empty body"), api_key, "read");
    throw Object.assign(new Error(model_error.message), { model_error });
  }
  const raw_id = response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? response.headers.get("cf-ray");
  const provider_request_id = raw_id && !raw_id.includes(api_key) && /^[A-Za-z0-9_.:/-]{1,128}$/u.test(raw_id) ? raw_id : undefined;
  const request_id = provider_request_id ?? `local_${crypto.randomUUID()}`;
  const reader = response.body.getReader();
  const frames = read_sse_frames(reader);
  const validator = new ModelStreamValidator();
  const diagnostics = protocol === "openai_chat_completions" ? new OpenAIStreamDiagnostics(
    { request_id, ...(provider_request_id ? { provider_request_id } : {}), model_id: input.model.id },
    typeof body.reasoning_effort === "string",
  ) : protocol === "google_gemini" ? new GeminiDiagnostics(request_id, request_started_at) : undefined;
  const pending: ModelStreamEvent[] = [];
  let pending_bytes = 0;
  let error_phase: NonNullable<ModelError["error_phase"]> = "decode";
  let cancelled = false;
  let terminal = false;
  let released = false;
  const encoder = new TextEncoder();
  const emit: EmitModelEvent = (event) => {
    if (cancelled) return;
    pending_bytes += encoder.encode(JSON.stringify(event)).byteLength;
    if (pending.length >= 4096 || pending_bytes > 4 * 1024 * 1024) throw stream_error("provider_error", "Model provider event batch exceeds limit");
    const previous_phase = error_phase;
    error_phase = "validate";
    validator.accept(event);
    error_phase = previous_phase;
    diagnostics?.accept(event);
    if (event.type === "model_finish") diagnostics?.mark_finish(event.finish_reason);
    pending.push(event);
  };
  const state = state_factory(emit, api_key, provider_request_id);
  emit({ type: "model_start", request_id, model_id: input.model.id });
  const abort_reader = (): void => { void reader.cancel().catch(() => {}); };
  input.abort_signal?.addEventListener("abort", abort_reader, { once: true });
  if (input.abort_signal?.aborted) abort_reader();
  const stream = new ReadableStream<ModelStreamEvent>({
    async pull(controller) {
      if (cancelled) return;
      try {
        if (!terminal) input.abort_signal?.throwIfAborted();
        while (!pending.length && !terminal && !cancelled) {
          error_phase = "read";
          const next = await frames.next();
          if (cancelled) return;
          input.abort_signal?.throwIfAborted();
          error_phase = "decode";
          if (!next.done) diagnostics?.observe_frame(next.value.data);
          if (next.done || state.accept(next.value)) {
            if (!next.done) diagnostics?.mark_boundary("done");
            else diagnostics?.mark_boundary("eof");
            state.finish(); error_phase = "validate"; validator.finish(); terminal = true;
            diagnostics?.finish(next.done ? "eof" : "done"); release();
          }
        }
      } catch (error) {
        if (cancelled) return;
        // 已确认的上游内容保留，不重发；只追加一个脱敏终态。
        const model_error: ModelError = input.abort_signal?.aborted
          ? { code: "cancelled", message: "Model request cancelled", retryable: false }
          : normalize_channel_error(error, api_key, error_phase, provider_request_id);
        pending.push({ type: "model_error", error: model_error });
        terminal = true; diagnostics?.finish("error", model_error.code); release();
      }
      const event = pending.shift();
      if (event) controller.enqueue(event);
      if (!pending.length) { pending_bytes = 0; if (terminal) controller.close(); }
    },
    cancel() { cancelled = true; pending.length = 0; diagnostics?.finish("cancelled"); release(); },
  }, { highWaterMark: 0 });
  return { stream, request: { ...(provider_request_id ? { request_id: provider_request_id } : {}), metadata: { provider_protocol: protocol } } };

  /** 不等待不可信 cancel 钩子；取消 socket 并回收监听器，避免终态受清理阻塞。 */
  function release(): void {
    if (released) return;
    released = true; cleanup(); input.abort_signal?.removeEventListener("abort", abort_reader);
    abort_controller.abort();
    void reader.cancel().catch(() => {}).finally(() => { try { reader.releaseLock(); } catch { /* 清理不覆盖主结果。 */ } });
  }
}
