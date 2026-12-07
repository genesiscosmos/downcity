/** iLink 客户端；传输协议核对 npm 2.4.10，所有请求复用 City 的代理与取消机制。 */
import { randomBytes } from "node:crypto";
import { outbound_http_fetch, OutboundHttpError } from "@downcity/city/http";

/** 扫码入口，账号地址同样受域名验证约束。 */
export const WECHAT_LOGIN_BASE_URL = "https://ilinkai.weixin.qq.com";

/** 安全错误，不复制服务端可能含凭据的正文。 */
export class WechatApiError extends Error {
  constructor(
    /** 协议码或 HTTP 状态码，网络错误时为空。 */
    readonly code: number | undefined,
    /** 用户必须重新扫码，不能自动重连。 */
    readonly login_required: boolean,
    /** 正常长轮询超时，可继续轮询。 */
    readonly timed_out = false,
  ) {
    super(login_required ? "微信登录已失效，请重新扫码登录" : timed_out ? "微信请求超时" : `微信请求失败${code === undefined ? "，请检查网络" : `（${code}）`}`);
    this.name = "WechatApiError";
  }
}

/** 只允许 iLink 微信域名的 HTTPS 根地址，禁止地址携带凭据或查询。 */
export function validate_wechat_base_url(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("微信 API 地址无效"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !/^ilink[a-z0-9-]*\.weixin\.qq\.com$/.test(url.hostname)
    || url.pathname !== "/" || url.search || url.hash) throw new Error("微信 API 地址不在允许范围内");
  return url.origin;
}

/** 保留大整数 ID，正则首先完整消费字符串，避免修改文本里的数字。 */
export function parse_wechat_json(text: string): Record<string, unknown> {
  const lossless = text.replace(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (token) => {
    if (token.startsWith('"') || !/^-?\d+$/.test(token)) return token;
    return Number.isSafeInteger(Number(token)) ? token : JSON.stringify(token);
  });
  const value: unknown = JSON.parse(lossless);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("微信响应格式无效");
  return value as Record<string, unknown>;
}

/** 单次 HTTP 请求，发送不在传输层自动重试，HTTP 重定向必须由调用者显式验证。 */
export async function wechat_request(input: {
  /** API 根地址。 */
  base_url: string;
  /** iLink 相对路径，可带编码后的查询参数。 */
  endpoint: string;
  /** 宿主持有的认证 token。 */
  token?: string;
  /** 有请求体时 POST，否则 GET。 */
  body?: Record<string, unknown>;
  /** 生命周期取消信号。 */
  signal: AbortSignal;
  /** 整体请求超时，默认十五秒。 */
  timeout_ms?: number;
}): Promise<Record<string, unknown>> {
  const base_url = validate_wechat_base_url(input.base_url);
  if (!/^ilink\/bot\/[a-z_/?=&%0-9A-Za-z.~-]+$/.test(input.endpoint)) throw new Error("微信 API 路径无效");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "iLink-App-Id": "bot",
    "iLink-App-ClientVersion": String((2 << 16) | (4 << 8) | 10),
  };
  if (input.body) {
    headers.AuthorizationType = "ilink_bot_token";
    headers["X-WECHAT-UIN"] = Buffer.from(String(randomBytes(4).readUInt32BE(0))).toString("base64");
  }
  if (input.token) headers.Authorization = `Bearer ${input.token}`;
  try {
    input.signal.throwIfAborted();
    const response = await outbound_http_fetch(`${base_url}/${input.endpoint}`, {
      method: input.body ? "POST" : "GET", headers, redirect: "manual", signal: input.signal,
      timeout_ms: input.timeout_ms ?? 15_000,
      ...(input.body ? { body: JSON.stringify({ ...input.body, base_info: { channel_version: "2.4.10", bot_agent: "Downcity/1.0" } }) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new WechatApiError(response.status, response.status === 401 || response.status === 403);
    }
    const text = await response.text();
    input.signal.throwIfAborted();
    if (text.length > 8 * 1024 * 1024) throw new Error("微信响应超过大小限制");
    const payload = parse_wechat_json(text);
    const code = [payload.ret, payload.errcode].find((value) => typeof value === "number" && value !== 0);
    if (typeof code === "number") throw new WechatApiError(code, code === -14);
    return payload;
  } catch (error) {
    if (input.signal.aborted) throw new Error("微信请求已取消");
    if (error instanceof WechatApiError) throw error;
    throw new WechatApiError(undefined, false, error instanceof OutboundHttpError && error.code === "timeout");
  }
}
