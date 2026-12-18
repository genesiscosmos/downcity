/**
 * Kernel 云浏览器的资源所有者。
 *
 * 每个 Web session 独占一个 Kernel browser，DOM 操作统一委托 Playwright。
 * 创建 REST 请求使用独立期限，调用取消后仍消费迟到响应并释放浏览器；
 * 删除不继承已取消的操作信号，失败资源保留到 close/dispose 重试。
 */
import { randomUUID } from "node:crypto";
import type {
  BrowserActInput, BrowserCloseSessionInput, BrowserCreateSessionInput,
  BrowserExtractInput, BrowserExtractResult, BrowserListSessionsResult,
  BrowserObservation, BrowserObserveInput, BrowserProvider,
} from "@/web/types/WebPower.js";
import type { KernelBrowserProviderOptions, KernelBrowserResource } from "@/web/types/KernelBrowserProvider.js";
import { PlaywrightBrowserProvider } from "@/web/providers/PlaywrightBrowserProvider.js";
import { run_browser_operation } from "@/web/providers/BrowserOperation.js";
import { safe_fetch } from "@/web/providers/WebHttp.js";

const API_URL = "https://api.onkernel.com/browsers";

/** 持有云浏览器生命周期，不向模型或设置页暴露带令牌的 CDP 地址。 */
export class KernelBrowserProvider implements BrowserProvider {
  readonly name = "kernel";
  /** 包括创建中、已发布和等待重试清理的全部资源。 */
  private readonly resources = new Set<KernelBrowserResource>();
  /** 创建任务在取消后仍需收尾，dispose 必须等待它们。 */
  private readonly pending = new Set<Promise<unknown>>();
  /** 释放时取消页面操作，但保留 REST 创建响应供回收。 */
  private readonly lifetime = new AbortController();

  constructor(private readonly options: KernelBrowserProviderOptions) {
    if (!options.api_key.trim()) throw new TypeError("KernelBrowserProvider requires api_key");
    if (options.proxy_mode && !["direct", "default"].includes(options.proxy_mode)) {
      throw new TypeError("Invalid Kernel proxy mode");
    }
    if (options.proxy_mode === "default" && !options.captcha_solver) {
      throw new TypeError("Kernel default proxy requires CAPTCHA solving to be enabled");
    }
  }

  async create_session(input: BrowserCreateSessionInput, upstream_signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(upstream_signal, async (signal) => {
      const task = this.create_browser(input, signal);
      this.pending.add(task);
      try { return await task; }
      finally { this.pending.delete(task); }
    });
  }

  /** REST 创建不重试，避免一次调用产生多个计费浏览器。 */
  private async create_browser(input: BrowserCreateSessionInput, signal: AbortSignal): Promise<BrowserObservation> {
    signal.throwIfAborted();
    const resource: KernelBrowserResource = { browser_id: `downcity-${randomUUID()}` };
    this.resources.add(resource);
    try {
      const response = await safe_fetch(API_URL, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          name: resource.browser_id,
          headless: this.options.headless ?? true,
          captcha_solver: { enabled: this.options.captcha_solver ?? false },
          proxy: { mode: this.options.proxy_mode ?? "direct" },
          timeout_seconds: 60,
        }),
        timeout_ms: this.options.timeout_ms,
        max_response_bytes: 64 * 1024,
        trusted_endpoint: true,
      });
      if (response.status < 200 || response.status >= 300) {
        // 明确拒绝的请求未取得资源；不让后续 DELETE 掩盖鉴权等原始错误。
        if (response.status >= 400 && response.status < 500) this.resources.delete(resource);
        throw new Error(`Kernel browser creation failed (HTTP ${response.status})`);
      }
      const body: unknown = JSON.parse(response.text);
      if (!body || typeof body !== "object" || !("session_id" in body)
        || typeof body.session_id !== "string" || !body.session_id.trim()) {
        throw new Error("Kernel returned an invalid browser session");
      }
      resource.browser_id = body.session_id;
      signal.throwIfAborted();
      if (!("cdp_ws_url" in body) || typeof body.cdp_ws_url !== "string") {
        throw new Error("Kernel returned no browser CDP endpoint");
      }
      const endpoint = new URL(body.cdp_ws_url);
      if (endpoint.protocol !== "wss:" || endpoint.username || endpoint.password) {
        throw new Error("Kernel returned an invalid browser CDP endpoint");
      }
      resource.delegate = new PlaywrightBrowserProvider({
        dedicated_browser: true,
        cdp_url: body.cdp_ws_url,
        default_url: this.options.default_url,
        timeout_ms: this.options.timeout_ms,
        max_observation_chars: this.options.max_observation_chars,
      });
      const observation = await resource.delegate.create_session(input, signal);
      signal.throwIfAborted();
      resource.session_id = observation.session_id;
      return { ...observation, provider: this.name };
    } catch (error) {
      if (!this.resources.has(resource)) throw error;
      try { await this.release(resource); }
      catch { throw new Error("Kernel browser creation failed; cleanup failed and will be retried on disposal"); }
      throw error;
    }
  }

  async observe(input: BrowserObserveInput, signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(signal, async (operation_signal) => ({
      ...await this.delegate(input.session_id).observe(input, operation_signal), provider: this.name,
    }));
  }

  async act(input: BrowserActInput, signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(signal, async (operation_signal) => ({
      ...await this.delegate(input.session_id).act(input, operation_signal), provider: this.name,
    }));
  }

  async extract(input: BrowserExtractInput, signal?: AbortSignal): Promise<BrowserExtractResult> {
    return await this.run_operation(signal, async (operation_signal) => ({
      ...await this.delegate(input.session_id).extract(input, operation_signal), provider: this.name,
    }));
  }

  async close_session(input: BrowserCloseSessionInput, signal?: AbortSignal): Promise<void> {
    await this.run_operation(signal, async () => await this.release(this.session(input.session_id)));
  }

  /** 只查询已发布会话，绝不调用创建 API 或初始化浏览器。 */
  async list_sessions(signal?: AbortSignal): Promise<BrowserListSessionsResult> {
    return await this.run_operation(signal, async (operation_signal) => {
      const results = await Promise.all([...this.resources]
        .filter((resource) => resource.session_id && !resource.closing)
        .map((resource) => resource.delegate!.list_sessions(operation_signal)));
      return { provider: this.name, sessions: results.flatMap((result) => result.sessions) };
    });
  }

  /** 全部操作共用取消边界；错误删除 Key 和 URL，防止 CDP JWT 出现在诊断中。 */
  private async run_operation<T>(upstream_signal: AbortSignal | undefined, execute: (signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      const signal = upstream_signal ? AbortSignal.any([upstream_signal, this.lifetime.signal]) : this.lifetime.signal;
      return await run_browser_operation(this.options.timeout_ms, signal, execute);
    } catch (error) {
      throw this.safe_error(error);
    }
  }

  /** 根据 Web ID 查找资源；清理失败的会话仍允许再次 close。 */
  private session(session_id: string): KernelBrowserResource {
    const resource = [...this.resources].find((item) => item.session_id === session_id);
    if (!resource) throw new Error("Unknown Kernel browser session");
    return resource;
  }

  /** 已开始关闭的资源只接受清理重试，不能继续访问可能已经删除的浏览器。 */
  private delegate(session_id: string): PlaywrightBrowserProvider {
    const resource = this.session(session_id);
    if (resource.closing || !resource.delegate) throw new Error("Kernel browser session is closing; retry closing it");
    return resource.delegate;
  }

  /** 关闭 CDP 与远程资源各自独立进行，一个失败不能阻止另一个释放。 */
  private async release(resource: KernelBrowserResource): Promise<void> {
    if (resource.cleanup) return await resource.cleanup;
    resource.closing = true;
    const cleanup = async () => {
      const results = await Promise.allSettled([
        (async () => {
          await resource.delegate?.dispose();
          delete resource.delegate;
        })(),
        (async () => {
          if (!resource.remote_deleted) await this.delete_browser(resource.browser_id);
          resource.remote_deleted = true;
        })(),
      ]);
      if (results.some((result) => result.status === "rejected")) {
        throw new Error("Kernel browser cleanup failed; retry closing the session or disposing the provider");
      }
      this.resources.delete(resource);
    };
    resource.cleanup = cleanup();
    try { await resource.cleanup; }
    finally { delete resource.cleanup; }
  }

  /** DELETE 的 404 表示已释放；不读取或回显服务商错误正文。 */
  private async delete_browser(browser_id: string): Promise<void> {
    const response = await safe_fetch(`${API_URL}/${encodeURIComponent(browser_id)}`, {
      method: "DELETE", headers: this.headers(), trusted_endpoint: true,
      timeout_ms: 10_000, max_response_bytes: 64 * 1024,
    });
    if (response.status !== 404 && (response.status < 200 || response.status >= 300)) {
      throw new Error(`Kernel browser deletion failed (HTTP ${response.status})`);
    }
  }

  /** 凭据只发送到固定的官方 API，HTTP 客户端拒绝重定向。 */
  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.options.api_key.trim()}`, "Content-Type": "application/json" };
  }

  /** 任意底层错误均先去除密钥和完整 URL，再进入 Power 返回值。 */
  private safe_error(error: unknown): Error {
    const message = error instanceof Error ? error.message : "Kernel browser operation failed";
    return new Error(message.split(this.options.api_key.trim()).join("[redacted]")
      .replace(/(?:https?|wss?):\/\/[^\s"'<>]+/giu, "[redacted-url]"));
  }

  /** 等待迟到创建任务收口；失败资源保留，后续 dispose 可以继续释放。 */
  async dispose(): Promise<void> {
    this.lifetime.abort(new Error("KernelBrowserProvider is disposed"));
    await Promise.allSettled([...this.pending]);
    const results = await Promise.allSettled([...this.resources].map((resource) => this.release(resource)));
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("Kernel browser disposal failed; retry disposal to release remaining resources");
    }
  }
}
