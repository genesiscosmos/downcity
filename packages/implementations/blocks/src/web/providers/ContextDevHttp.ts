/**
 * Context.dev Search / Scrape 的 REST 请求边界。
 * 复用 WebHttp 的超时、响应大小和禁止 API 重定向规则；错误只包含操作和状态，不回显正文或凭据。
 */
import type { ContextDevProviderOptions } from "@/web/types/WebProviderOptions.js";
import { safe_fetch } from "@/web/providers/WebHttp.js";

/** 向固定官方 endpoint 发送 JSON，并拒绝非对象响应。 */
export async function request_context_dev<TResponse>(
  operation: "search" | "scrape",
  body: Readonly<Record<string, unknown>>,
  options: ContextDevProviderOptions,
): Promise<TResponse> {
  const response = await safe_fetch(`https://api.context.dev/v1/web/${operation}`, {
    method: "POST",
    trusted_endpoint: true,
    timeout_ms: options.timeout_ms,
    max_response_bytes: options.max_response_bytes,
    headers: {
      authorization: `Bearer ${options.api_key.trim()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Context.dev ${operation} failed with HTTP ${response.status}`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(response.text);
  } catch {
    throw new Error(`Context.dev ${operation} returned invalid JSON`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Context.dev ${operation} returned an invalid response`);
  }
  return payload as TResponse;
}
