/**
 * 自动启动本地 Chrome/Chromium 的 BrowserProvider。
 *
 * 关键点（中文）
 * - 使用 Block 私有目录中的持久 profile，保留用户主动建立的登录状态。
 * - Provider 只终止自己启动的进程；崩溃后残留且仍可连接的浏览器仅作为外部 CDP 使用。
 * - 浏览器动作仍统一委托给 PlaywrightBrowserProvider，避免形成第二套页面协议。
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  BrowserActInput,
  BrowserCloseSessionInput,
  BrowserCreateSessionInput,
  BrowserExtractInput,
  BrowserExtractResult,
  BrowserListSessionsResult,
  BrowserObservation,
  BrowserObserveInput,
  BrowserProvider,
} from "@/web/types/WebBlock.js";
import type { LocalBrowserProviderOptions } from "@/web/types/WebProviderOptions.js";
import { PlaywrightBrowserProvider } from "@/web/providers/PlaywrightBrowserProvider.js";
import { run_browser_operation, wait_for_browser } from "@/web/providers/BrowserOperation.js";
import {
  local_browser_proxy_key,
  resolve_local_browser_proxy_args,
} from "@/web/providers/LocalBrowserProxy.js";

const STARTUP_FILE = "DevToolsActivePort";
const PROXY_KEY_FILE = "downcity-proxy.sha256";
const DEFAULT_TIMEOUT_MS = 30_000;

/** 拥有本地浏览器进程并暴露统一 BrowserProvider 协议。 */
export class LocalBrowserProvider implements BrowserProvider {
  readonly name = "local-chromium";

  /** 实际执行页面动作的 CDP Provider。 */
  private delegate: PlaywrightBrowserProvider | null = null;
  /** 当前实例自己启动的浏览器进程。 */
  private browser_process: ChildProcess | null = null;
  /** 并发启动共享的初始化 Promise。 */
  private initialization: Promise<PlaywrightBrowserProvider> | null = null;
  /** 当前浏览器启动时的代理配置摘要。 */
  private proxy_key: string | null = null;
  /** Provider 是否已释放。 */
  private disposed = false;

  constructor(private readonly options: LocalBrowserProviderOptions) {
    if (!path.isAbsolute(options.profile_path)) {
      throw new TypeError("LocalBrowserProvider profile_path must be absolute");
    }
  }

  async create_session(input: BrowserCreateSessionInput, signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(signal, (delegate, operation_signal) => delegate.create_session(input, operation_signal), true);
  }

  async observe(input: BrowserObserveInput, signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(signal, (delegate, operation_signal) => delegate.observe(input, operation_signal));
  }

  async act(input: BrowserActInput, signal?: AbortSignal): Promise<BrowserObservation> {
    return await this.run_operation(signal, (delegate, operation_signal) => delegate.act(input, operation_signal));
  }

  async extract(input: BrowserExtractInput, signal?: AbortSignal): Promise<BrowserExtractResult> {
    return await this.run_operation(signal, (delegate, operation_signal) => delegate.extract(input, operation_signal));
  }

  async close_session(input: BrowserCloseSessionInput, signal?: AbortSignal): Promise<void> {
    await this.run_operation(signal, (delegate, operation_signal) => delegate.close_session(input, operation_signal));
  }

  /** 只读取已经持有的会话；状态页和会话列表不得通过初始化启动 Chrome。 */
  async list_sessions(signal?: AbortSignal): Promise<BrowserListSessionsResult> {
    signal?.throwIfAborted();
    if (this.disposed) throw new Error("LocalBrowserProvider is disposed");
    return this.delegate ? await this.delegate.list_sessions(signal) : { provider: this.name, sessions: [] };
  }

  /** 初始化可以被多个调用共享；单个调用取消后不得继续创建页面或操作页面。 */
  private async run_operation<T>(
    upstream_signal: AbortSignal | undefined,
    execute: (delegate: PlaywrightBrowserProvider, signal: AbortSignal) => Promise<T>,
    refresh_proxy = false,
  ): Promise<T> {
    return await run_browser_operation(this.options.timeout_ms, upstream_signal, async (signal) => {
      const delegate = await wait_for_browser(this.ensure_delegate(refresh_proxy), signal);
      if (this.disposed) throw new Error("LocalBrowserProvider is disposed");
      return await execute(delegate, signal);
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    // 初始化也可能持有子进程；先等待其结束，再统一释放资源。
    await this.initialization?.catch(() => undefined);
    const delegate = this.delegate;
    this.delegate = null;
    await delegate?.dispose();
    const browser_process = this.browser_process;
    this.browser_process = null;
    if (browser_process) await stop_process(browser_process);
  }

  /** 初始化或复用当前 profile 已暴露的 CDP 浏览器。 */
  private async ensure_delegate(refresh_proxy = false): Promise<PlaywrightBrowserProvider> {
    if (this.disposed) throw new Error("LocalBrowserProvider is disposed");
    if (this.initialization) return await this.initialization;
    if (this.delegate && !refresh_proxy) return this.delegate;
    this.initialization = this.prepare_delegate();
    try {
      return await this.initialization;
    } finally {
      this.initialization = null;
    }
  }

  /** 新建 session 前检查代理；已有页面继续可观察、可关闭，不在配置变更时丢失。 */
  private async prepare_delegate(): Promise<PlaywrightBrowserProvider> {
    const proxy_args = resolve_local_browser_proxy_args();
    const proxy_key = local_browser_proxy_key(proxy_args);
    if (this.delegate) {
      if (this.proxy_key === proxy_key) return this.delegate;
      const { sessions } = await this.delegate.list_sessions();
      if (sessions.length) {
        throw new Error("Browser proxy settings changed. Close existing browser sessions before creating a new session.");
      }
      if (!this.browser_process) {
        throw new Error("Browser proxy settings changed. Close the previously running Web Block browser and retry; this provider does not own that process.");
      }
      await this.delegate.dispose();
      this.delegate = null;
      await stop_process(this.browser_process);
      this.browser_process = null;
      await unlink(path.join(this.options.profile_path, STARTUP_FILE)).catch(() => undefined);
    }
    return await this.initialize_delegate(proxy_args, proxy_key);
  }

  /** 准备 profile、启动浏览器并创建 CDP delegate。 */
  private async initialize_delegate(proxy_args: string[], proxy_key: string): Promise<PlaywrightBrowserProvider> {
    const profile_path = path.resolve(this.options.profile_path);
    await mkdir(profile_path, { recursive: true, mode: 0o700 });
    const startup_path = path.join(profile_path, STARTUP_FILE);
    const proxy_key_path = path.join(profile_path, PROXY_KEY_FILE);
    const existing_endpoint = await read_cdp_endpoint(startup_path);
    if (existing_endpoint) {
      const existing = this.create_delegate(existing_endpoint);
      let reachable = false;
      try {
        // 探测只验证 CDP，不访问默认网页，避免把网页网络错误误判为进程失效。
        const observation = await existing.create_session({ url: "about:blank" });
        await existing.close_session({ session_id: observation.session_id });
        reachable = true;
      } catch {
        await existing.dispose();
        await unlink(startup_path).catch(() => undefined);
      }
      if (reachable) {
        const existing_proxy_key = await readFile(proxy_key_path, "utf8").catch(() => "");
        if (existing_proxy_key.trim() !== proxy_key) {
          await existing.dispose();
          throw new Error("The running Web Block browser has different or unknown proxy settings. Close that browser and retry.");
        }
        if (this.disposed) {
          await existing.dispose();
          throw new Error("LocalBrowserProvider is disposed");
        }
        this.proxy_key = proxy_key;
        this.delegate = existing;
        return existing;
      }
    }

    const executable_path = await resolve_browser_executable(this.options.executable_path);
    if (this.disposed) throw new Error("LocalBrowserProvider is disposed");
    const browser_process = spawn(executable_path, [
      "--remote-debugging-port=0",
      `--user-data-dir=${profile_path}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...proxy_args,
      "about:blank",
    ], { stdio: "ignore", windowsHide: true });
    this.browser_process = browser_process;
    const startup_error = new Promise<never>((_resolve, reject) => {
      browser_process.once("error", reject);
      browser_process.once("exit", (code, signal) => {
        reject(new Error(`Local browser exited during startup: ${code ?? signal ?? "unknown"}`));
      });
    });
    let endpoint: string;
    try {
      endpoint = await Promise.race([
        wait_for_cdp_endpoint(startup_path, this.options.timeout_ms ?? DEFAULT_TIMEOUT_MS),
        startup_error,
      ]);
      await writeFile(proxy_key_path, proxy_key, { mode: 0o600 });
    } catch (error) {
      if (this.browser_process === browser_process) this.browser_process = null;
      await stop_process(browser_process);
      throw error;
    }
    if (this.disposed) {
      if (this.browser_process === browser_process) this.browser_process = null;
      await stop_process(browser_process);
      throw new Error("LocalBrowserProvider is disposed");
    }
    const delegate = this.create_delegate(endpoint);
    this.proxy_key = proxy_key;
    this.delegate = delegate;
    return delegate;
  }

  /** 用统一页面参数创建 Playwright CDP Provider。 */
  private create_delegate(cdp_url: string): PlaywrightBrowserProvider {
    return new PlaywrightBrowserProvider({
      dedicated_browser: true,
      cdp_url,
      ...(this.options.default_url ? { default_url: this.options.default_url } : {}),
      ...(this.options.timeout_ms !== undefined ? { timeout_ms: this.options.timeout_ms } : {}),
      ...(this.options.max_observation_chars !== undefined
        ? { max_observation_chars: this.options.max_observation_chars }
        : {}),
    });
  }
}

/** 等待 Chrome 写入 DevToolsActivePort。 */
async function wait_for_cdp_endpoint(file_path: string, timeout_ms: number): Promise<string> {
  const deadline = Date.now() + Math.min(60_000, Math.max(1_000, timeout_ms));
  while (Date.now() < deadline) {
    const endpoint = await read_cdp_endpoint(file_path);
    if (endpoint) return endpoint;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Local browser did not expose CDP within ${timeout_ms} ms`);
}

/** 从 Chrome 启动文件读取本地 CDP 地址。 */
async function read_cdp_endpoint(file_path: string): Promise<string | null> {
  try {
    const [port] = (await readFile(file_path, "utf8")).trim().split(/\r?\n/u);
    if (!/^\d+$/u.test(port)) return null;
    return `http://127.0.0.1:${port}`;
  } catch {
    return null;
  }
}

/** 查找当前操作系统可用的 Chrome/Chromium。 */
async function resolve_browser_executable(explicit_path: string | undefined): Promise<string> {
  const candidates = explicit_path?.trim()
    ? [explicit_path.trim()]
    : browser_candidates();
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // 继续尝试下一个平台候选。
    }
  }
  throw new Error("No local Chrome or Chromium executable was found");
}

/** 返回当前平台的浏览器候选路径。 */
function browser_candidates(): string[] {
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
  }
  if (process.platform === "win32") {
    return [
      path.join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google/Chrome/Application/chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Google/Chrome/Application/chrome.exe"),
      path.join(process.env.LOCALAPPDATA ?? "", "Google/Chrome/Application/chrome.exe"),
    ];
  }
  const path_directories = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]
    .flatMap((name) => path_directories.map((directory) => path.join(directory, name)));
}

/** 等待已拥有子进程退出，超时后由调用方决定是否强制终止。 */
async function wait_for_exit(browser_process: ChildProcess, timeout_ms: number): Promise<void> {
  if (browser_process.exitCode !== null || browser_process.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, timeout_ms);
    browser_process.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

/** 终止当前 Provider 明确拥有的浏览器进程。 */
async function stop_process(browser_process: ChildProcess): Promise<void> {
  if (browser_process.exitCode !== null || browser_process.signalCode !== null) return;
  browser_process.kill("SIGTERM");
  await wait_for_exit(browser_process, 3_000);
  if (browser_process.exitCode === null && browser_process.signalCode === null) {
    browser_process.kill("SIGKILL");
    await wait_for_exit(browser_process, 3_000);
    if (browser_process.exitCode === null && browser_process.signalCode === null) {
      throw new Error("Local browser could not be stopped; its profile cannot be reused yet");
    }
  }
}
