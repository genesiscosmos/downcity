/**
 * WebPower：provider-neutral 的联网与浏览器能力边界。
 *
 * 关键点（中文）
 * - 浏览器 provider 在 Action 首次使用时按执行作用域惰性创建。
 * - 搜索、文档读取与浏览器 session 是三个独立能力。
 * - 浏览器长期资源由 provider 拥有，并在 Power dispose 时统一释放。
 * - 配置属于 Web 工作区，不声明独立的设置中心 Config 面板。
 */

import { Power, create_action } from "@downcity/city/power";
import type {
  PowerJsonObject,
  PowerActionResult,
  PowerAvailability,
} from "@downcity/city/power";
import { z } from "zod";
import type {
  BrowserActInput,
  BrowserCloseSessionInput,
  BrowserCreateSessionInput,
  BrowserExtractInput,
  BrowserObserveInput,
  BrowserProvider,
  BrowserProviderFactory,
  BrowserSemanticActInput,
  BrowserSemanticExtractInput,
  WebDocumentProvider,
  WebOpenInput,
  WebPowerOptions,
  WebPowerConfig,
  WebSearchInput,
  WebSearchProvider,
} from "@/web/types/WebPower.js";
import { WEB_POWER_ACTIONS } from "@/web/types/WebPower.js";
import { PlaywrightBrowserProvider } from "@/web/providers/PlaywrightBrowserProvider.js";
import { LocalBrowserProvider } from "@/web/providers/LocalBrowserProvider.js";
import { KernelBrowserProvider } from "@/web/providers/KernelBrowserProvider.js";
import { run_browser_operation, wait_for_browser } from "@/web/providers/BrowserOperation.js";
import { TavilySearchProvider } from "@/web/providers/TavilySearchProvider.js";
import { ExaSearchProvider } from "@/web/providers/ExaSearchProvider.js";
import { DeepSeekSearchProvider } from "@/web/providers/DeepSeekSearchProvider.js";
import { DeepSeekDocumentProvider } from "@/web/providers/DeepSeekDocumentProvider.js";
import { FetchDocumentProvider } from "@/web/providers/FetchDocumentProvider.js";
import { FirecrawlDocumentProvider } from "@/web/providers/FirecrawlDocumentProvider.js";
import { ContextDevSearchProvider } from "@/web/providers/ContextDevSearchProvider.js";
import { ContextDevDocumentProvider } from "@/web/providers/ContextDevDocumentProvider.js";
import { register_web_power_config_actions } from "@/web/host/WebPowerConfigActions.js";
import { register_web_power_host_actions } from "@/web/host/WebPowerHostActions.js";

const URL_SCHEMA = z.string().url();
const SESSION_ID_SCHEMA = z.string().trim().min(1);
const MAX_CHARS_SCHEMA = z.number().int().min(1).max(100_000).optional();

/** 校验 ref/selector 目标并要求 ref 携带观察代次。 */
const BROWSER_TARGET_SCHEMA = z.object({
  ref: z.string().trim().min(1).optional(),
  selector: z.string().trim().min(1).optional(),
  observation_generation: z.number().int().min(1).optional(),
}).superRefine((value, context) => {
  if (Boolean(value.ref) === Boolean(value.selector)) {
    context.addIssue({
      code: "custom",
      message: "Exactly one of ref or selector is required",
    });
  }
  if (value.ref && value.observation_generation === undefined) {
    context.addIssue({
      code: "custom",
      message: "observation_generation is required with ref",
    });
  }
});

const BROWSER_ACTION_SCHEMA = z.discriminatedUnion("type", [
  z.object({ type: z.literal("goto"), url: URL_SCHEMA }),
  BROWSER_TARGET_SCHEMA.extend({ type: z.literal("click") }),
  BROWSER_TARGET_SCHEMA.extend({ type: z.literal("fill"), value: z.string() }),
  BROWSER_TARGET_SCHEMA.extend({
    type: z.literal("press"),
    key: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("scroll"),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({
    type: z.literal("wait"),
    milliseconds: z.number().int().min(0).max(60_000).optional(),
  }),
]);

/** 把异常转换为 action 的稳定失败结果。 */
function failure_result(error: unknown): PowerActionResult<PowerJsonObject> {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: message, message };
}

/** WebPower：组合显式注入的 Web provider。 */
export class WebPower extends Power {
  /** 当前 power 稳定名称。 */
  readonly name = "web";

  /** 插件标题。 */
  readonly title = "Web";
  /** 当前 Power 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "联网", en: "Web" };

  /** 插件说明。 */
  readonly description =
    "Provides structured web search, document reading, and browser sessions through configured providers.";

  /** 构造时注入的 Provider 与固定配置。 */
  private readonly options: WebPowerOptions;

  /** WebPower 自己拥有的搜索 Provider。 */
  private readonly search_provider: WebSearchProvider | undefined;

  /** WebPower 自己拥有的文档 Provider。 */
  private readonly document_provider: WebDocumentProvider | undefined;

  /** 可选的浏览器 Provider 工厂。 */
  private readonly browser_provider_factory: BrowserProviderFactory | undefined;

  /** 按 Agent 与 Workspace 执行作用域持有的浏览器 Provider。 */
  private readonly browser_providers = new Map<string, Promise<BrowserProvider>>();
  /** 已成功释放的注入 Provider，不因另一个资源失败而重复释放。 */
  private readonly released_providers = new WeakSet<WebSearchProvider | WebDocumentProvider>();

  constructor(options: WebPowerOptions = {}) {
    super();
    assert_supported_config(options.config);
    this.options = {
      ...(options.config ? { config: { ...options.config } } : {}),
      ...(options.search_provider ? { search_provider: options.search_provider } : {}),
      ...(options.document_provider ? { document_provider: options.document_provider } : {}),
      ...(options.browser_provider_factory
        ? { browser_provider_factory: options.browser_provider_factory }
        : {}),
    };
    this.search_provider = options.search_provider;
    this.document_provider = options.document_provider;
    this.browser_provider_factory = options.browser_provider_factory;
  }

  /** 注册 Web Power 的状态与配置 actions。 */
  initialize(context: import("@downcity/city/power").PowerLifecycleContext): void {
    context.abort_signal.throwIfAborted();
    register_web_power_config_actions(context, {
      after_save: async () => await this.dispose_all_browser_providers(),
    });
    register_web_power_host_actions(context);
  }

  /** 释放当前 Power 实例持有的全部浏览器资源。 */
  async dispose(): Promise<void> {
    const providers = new Set<WebSearchProvider | WebDocumentProvider>([
      ...(this.search_provider ? [this.search_provider] : []),
      ...(this.document_provider ? [this.document_provider] : []),
    ]);
    const results = await Promise.allSettled([
      this.dispose_all_browser_providers(),
      ...[...providers].map(async (provider) => {
        if (this.released_providers.has(provider)) return;
        await provider.dispose?.();
        this.released_providers.add(provider);
      }),
    ]);
    const errors = rejected_reasons(results);
    if (errors.length > 0) {
      throw new AggregateError(errors, "WebPower disposal failed");
    }
  }

  /** 关闭全部按旧配置创建的浏览器 provider。 */
  private async dispose_all_browser_providers(): Promise<void> {
    const providers = [...this.browser_providers.entries()];
    const results = await Promise.allSettled(providers.map(async ([key, provider_promise]) => {
      let provider: BrowserProvider;
      try { provider = await provider_promise; }
      catch (error) {
        // 创建失败没有可释放实例，不让已拒绝的缓存阻挡后续重新创建。
        if (this.browser_providers.get(key) === provider_promise) this.browser_providers.delete(key);
        throw error;
      }
      await provider.dispose();
      if (this.browser_providers.get(key) === provider_promise) this.browser_providers.delete(key);
    }));
    const errors = rejected_reasons(results);
    if (errors.length > 0) {
      throw new AggregateError(errors, "WebPower browser providers disposal failed");
    }
  }

  /** 为 Provider 初始化和实际操作共用完整期限，并传播会话取消。 */
  private async execute_browser_action(
    context: import("@downcity/city/power").PowerContext,
    execute: (provider: BrowserProvider, signal: AbortSignal) => Promise<PowerActionResult<PowerJsonObject>>,
  ): Promise<PowerActionResult<PowerJsonObject>> {
    try {
      return await run_browser_operation(this.resolve_config(context).timeout_ms, context.abort_signal, async (signal) => {
        const provider = await wait_for_browser(this.ensure_browser_provider(context), signal);
        if (!provider) return failure_result("WebPower browser provider is not configured");
        return await execute(provider, signal);
      });
    } catch (error) {
      return failure_result(error);
    }
  }

  /** 返回当前作用域配置的浏览器 provider。 */
  private async ensure_browser_provider(
    context: import("@downcity/city/power").PowerContext,
  ): Promise<BrowserProvider | undefined> {
    const scope_key = web_provider_key(context);
    const existing = this.browser_providers.get(scope_key);
    if (existing) return await existing;
    const config = this.resolve_config(context);
    const factory = this.browser_provider_factory
      ?? resolve_builtin_browser_factory(config);
    if (!factory) return undefined;
    const provider_promise = Promise.resolve(factory({
      agent_id: context.agent.id,
      ...(context.workspace ? { workspace_id: context.workspace.id } : {}),
      data_path: context.storage.path,
      env: context.workspace?.env ?? {},
      config,
    }));
    this.browser_providers.set(scope_key, provider_promise);
    try {
      return await provider_promise;
    } catch (error) {
      if (this.browser_providers.get(scope_key) === provider_promise) {
        this.browser_providers.delete(scope_key);
      }
      throw error;
    }
  }

  /** 合并 City 配置与构造时固定配置。 */
  private resolve_config(
    context: import("@downcity/city/power").PowerContext,
  ): WebPowerConfig {
    const config = {
      search_provider: "auto",
      document_provider: "fetch",
      browser_provider: "local",
      timeout_ms: 30_000,
      max_observation_chars: 12_000,
      ...context.config,
      ...this.options.config,
    } as WebPowerConfig;
    assert_supported_config(config);
    return config;
  }

  /** 根据配置和当前环境选择搜索 Provider。 */
  private resolve_search_provider(
    context: import("@downcity/city/power").PowerContext,
    config: WebPowerConfig,
  ): WebSearchProvider | undefined {
    if (this.search_provider) return this.search_provider;
    const selected = config.search_provider ?? "auto";
    if (selected === "disabled") return undefined;
    const tavily_api_key = read_secret(config.tavily_api_key, context.workspace?.env.TAVILY_API_KEY);
    const exa_api_key = read_secret(config.exa_api_key, context.workspace?.env.EXA_API_KEY);
    const deepseek_api_key = read_secret(config.deepseek_api_key, context.workspace?.env.DEEPSEEK_API_KEY);
    const context_dev_api_key = read_secret(config.context_dev_api_key, context.workspace?.env.CONTEXT_DEV_API_KEY);
    const timeout_ms = config.timeout_ms;
    if ((selected === "auto" || selected === "tavily") && tavily_api_key) {
      return new TavilySearchProvider({ api_key: tavily_api_key, timeout_ms });
    }
    if ((selected === "auto" || selected === "exa") && exa_api_key) {
      return new ExaSearchProvider({ api_key: exa_api_key, timeout_ms });
    }
    if ((selected === "auto" || selected === "deepseek") && deepseek_api_key) {
      return new DeepSeekSearchProvider({ api_key: deepseek_api_key, timeout_ms });
    }
    if ((selected === "auto" || selected === "context_dev") && context_dev_api_key) {
      return new ContextDevSearchProvider({ api_key: context_dev_api_key, timeout_ms });
    }
    return undefined;
  }

  /** 根据配置和当前环境选择网页正文 Provider。 */
  private resolve_document_provider(
    context: import("@downcity/city/power").PowerContext,
    config: WebPowerConfig,
  ): WebDocumentProvider | undefined {
    if (this.document_provider) return this.document_provider;
    const selected = config.document_provider ?? "fetch";
    if (selected === "disabled") return undefined;
    if (selected === "fetch") {
      return new FetchDocumentProvider({
        timeout_ms: config.timeout_ms,
        max_chars: config.max_observation_chars,
      });
    }
    if (selected === "deepseek") {
      const api_key = read_secret(config.deepseek_api_key, context.workspace?.env.DEEPSEEK_API_KEY);
      return api_key
        ? new DeepSeekDocumentProvider({ api_key, timeout_ms: config.timeout_ms })
        : undefined;
    }
    if (selected === "context_dev") {
      const api_key = read_secret(config.context_dev_api_key, context.workspace?.env.CONTEXT_DEV_API_KEY);
      return api_key
        ? new ContextDevDocumentProvider({ api_key, timeout_ms: config.timeout_ms })
        : undefined;
    }
    const api_key = read_secret(
      config.firecrawl_api_key,
      context.workspace?.env.FIRECRAWL_API_KEY,
    );
    return api_key
      ? new FirecrawlDocumentProvider({ api_key, timeout_ms: config.timeout_ms })
      : undefined;
  }

  /** 检查当前执行范围是否配置了至少一种 Web 能力。 */
  availability(
    context: import("@downcity/city/power").PowerContext,
  ): PowerAvailability {
    const config = this.resolve_config(context);
    const available = Boolean(this.resolve_search_provider(context, config)
      || this.resolve_document_provider(context, config)
      || this.resolve_browser_provider_type(config, context));
    return {
      enabled: true,
      available,
      reasons: available ? [] : ["WebPower has no configured provider"],
    };
  }

  /** 返回当前配置实际选择的浏览器 Provider 类型；未配置时为空。 */
  private resolve_browser_provider_type(
    config: WebPowerConfig,
    context: import("@downcity/city/power").PowerContext,
  ): string {
    if (this.browser_provider_factory) return "injected";
    if (config.browser_provider === "kernel" && !read_secret(config.kernel_api_key, context.workspace?.env.KERNEL_API_KEY)) return "";
    return config.browser_provider === "disabled" ? "" : config.browser_provider ?? "local";
  }

  /** 给模型注入最小且与当前已配置能力一致的使用说明。 */
  system(context: import("@downcity/city/power").PowerContext): string {
    const config = this.resolve_config(context);
    const has_direct_web = Boolean(
      this.resolve_search_provider(context, config)
      || this.resolve_document_provider(context, config),
    );
    const has_browser = Boolean(
      this.resolve_browser_provider_type(config, context),
    );
    return [
      "# Web Power",
      "",
      ...(has_direct_web
        ? ["Use direct search or document reading before starting a browser session."]
        : []),
      ...(has_browser
        ? [
            "Use browser actions only for dynamic pages, navigation, or interaction.",
            "Inspect the page, then use observation_generation and element refs for browser actions; use CSS selectors only for explicit deterministic automation.",
            "Do not perform consequential actions such as submitting, sending, purchasing, uploading, or deleting without host approval.",
            "Close every browser session created for the task when it is no longer needed.",
          ]
        : []),
    ].join("\n");
  }

  /** WebPower 结构化 actions。 */
  readonly actions = {
    [WEB_POWER_ACTIONS.status]: create_action({
      description: "Inspect which Web providers are active for the current scope.",
      returns: "provider, search_provider, document_provider, browser_provider, available, reasons",
      access: "read",
      input_schema: z.object({}).passthrough(),
      execute: async ({ context }) => {
        const config = this.resolve_config(context);
        const availability = this.availability(context);
        return {
          success: true,
          data: {
            provider: this.name,
            search_provider: this.resolve_search_provider(context, config)?.name ?? "",
            document_provider: this.resolve_document_provider(context, config)?.name ?? "",
            browser_provider: this.resolve_browser_provider_type(config, context),
            available: availability.available,
            reasons: availability.reasons,
          },
          message: "web status read",
        };
      },
    }),

    [WEB_POWER_ACTIONS.search]: create_action({
      description: "Search the web with the configured search provider.",
      returns: "results(title, url, snippet, published_at)",
      access: "read",
      input_schema: z.object({
        query: z.string().trim().min(1),
        limit: z.number().int().min(1).max(100).optional(),
        domains: z.array(z.string().trim().min(1)).max(50).optional(),
      }),
      examples: [{ title: "Search official sources", payload: { query: "Playwright CDP documentation", limit: 5 } }],
      execute: async ({ context, input }) => {
        const config = this.resolve_config(context);
        const search_provider = this.resolve_search_provider(context, config);
        if (!search_provider) {
          return failure_result("WebPower search provider is not configured");
        }
        try {
          const result = await search_provider.search(input as WebSearchInput);
          return { success: true, data: result, message: "web search completed" };
        } catch (error) {
          return failure_result(error);
        }
      },
    }),

    [WEB_POWER_ACTIONS.open]: create_action({
      result_budget: "content",
      description: "Read a known URL with the configured document provider.",
      returns: "url, title, text, truncated",
      access: "read",
      input_schema: z.object({ url: URL_SCHEMA, max_chars: MAX_CHARS_SCHEMA }),
      examples: [{ title: "Read official documentation", payload: { url: "https://playwright.dev/docs/api/class-playwright" } }],
      execute: async ({ context, input }) => {
        const config = this.resolve_config(context);
        const document_provider = this.resolve_document_provider(context, config);
        if (!document_provider) {
          return failure_result("WebPower document provider is not configured");
        }
        try {
          const result = await document_provider.open(input as WebOpenInput);
          return { success: true, data: result, message: "web document opened" };
        } catch (error) {
          return failure_result(error);
        }
      },
    }),

    [WEB_POWER_ACTIONS.browser_create_session]: create_action({
      result_budget: "content",
      description: "Create a browser session with an optional initial URL.",
      returns: "session_id, provider, url",
      access: "write",
      input_schema: z.object({
        url: URL_SCHEMA.optional(),
        include_screenshot: z.boolean().optional(),
      }),
      examples: [{ title: "Open a page", payload: { url: "https://example.com" } }],
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => {
        const result = await provider.create_session(input as BrowserCreateSessionInput, signal);
        if (signal.aborted) {
          // 自定义 Provider 也可能迟到；禁止将迟到页面注册为可用结果。
          void run_browser_operation(3_000, undefined, (cleanup_signal) => provider.close_session({ session_id: result.session_id }, cleanup_signal)).catch(() => undefined);
          signal.throwIfAborted();
        }
        return { success: true, data: result, message: "browser session created" };
      }),
    }),

    [WEB_POWER_ACTIONS.browser_observe]: create_action({
      result_budget: "content",
      description: "Observe the current browser page as text and an optional screenshot.",
      returns: "url, title, text, screenshot_path",
      access: "read",
      input_schema: z.object({
        session_id: SESSION_ID_SCHEMA,
        include_screenshot: z.boolean().optional(),
      }),
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => ({
        success: true,
        data: await provider.observe(input as BrowserObserveInput, signal),
        message: "browser observed",
      })),
    }),

    [WEB_POWER_ACTIONS.browser_act]: create_action({
      result_budget: "content",
      description: "Execute one deterministic browser action and return the resulting observation.",
      returns: "ok, action, url, observation",
      access: "write",
      input_schema: z.object({
        session_id: SESSION_ID_SCHEMA,
        action: BROWSER_ACTION_SCHEMA,
        include_screenshot: z.boolean().optional(),
      }),
      examples: [{
        title: "Click an observed element",
        payload: {
          session_id: "session-id",
          action: { type: "click", ref: "e1", observation_generation: 1 },
        },
      }],
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => ({
        success: true,
        data: await provider.act(input as BrowserActInput, signal),
        message: "browser action completed",
      })),
    }),

    [WEB_POWER_ACTIONS.browser_semantic_act]: create_action({
      result_budget: "content",
      description: "Execute one natural-language browser action through a semantic provider.",
      returns: "ok, instruction, url, observation",
      access: "write",
      input_schema: z.object({
        session_id: SESSION_ID_SCHEMA,
        instruction: z.string().trim().min(1),
        include_screenshot: z.boolean().optional(),
      }),
      examples: [{
        title: "Use a semantic browser action",
        payload: {
          session_id: "session-id",
          instruction: "Click the sign in button",
        },
      }],
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => {
        if (!provider.semantic_act) return failure_result("WebPower semantic browser action provider is not configured");
        return { success: true, data: await provider.semantic_act(input as BrowserSemanticActInput, signal), message: "semantic browser action completed" };
      }),
    }),

    [WEB_POWER_ACTIONS.browser_extract]: create_action({
      result_budget: "content",
      description: "Extract text from the page body or a CSS selector.",
      returns: "url, text, truncated, selector",
      access: "read",
      input_schema: z.object({
        session_id: SESSION_ID_SCHEMA,
        selector: z.string().trim().min(1).optional(),
        max_chars: MAX_CHARS_SCHEMA,
      }),
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => ({
        success: true,
        data: await provider.extract(input as BrowserExtractInput, signal),
        message: "browser content extracted",
      })),
    }),

    [WEB_POWER_ACTIONS.browser_semantic_extract]: create_action({
      result_budget: "content",
      description: "Extract page content through a semantic provider.",
      returns: "url, text, extracted, truncated",
      access: "read",
      input_schema: z.object({
        session_id: SESSION_ID_SCHEMA,
        instruction: z.string().trim().min(1),
        max_chars: MAX_CHARS_SCHEMA,
      }),
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => {
        if (!provider.semantic_extract) return failure_result("WebPower semantic browser extract provider is not configured");
        return { success: true, data: await provider.semantic_extract(input as BrowserSemanticExtractInput, signal), message: "semantic browser content extracted" };
      }),
    }),

    [WEB_POWER_ACTIONS.browser_close_session]: create_action({
      description: "Close a browser session and release its page resources.",
      returns: "session_id, closed",
      access: "write",
      input_schema: z.object({ session_id: SESSION_ID_SCHEMA }),
      execute: async ({ context, input }) => this.execute_browser_action(context, async (provider, signal) => {
        await provider.close_session(input as BrowserCloseSessionInput, signal);
        return { success: true, data: { session_id: input.session_id, closed: true }, message: "browser session closed" };
      }),
    }),

    [WEB_POWER_ACTIONS.browser_list_sessions]: create_action({
      description: "List the browser sessions the configured provider still owns.",
      returns: "provider, sessions(session_id, url, title, observation_generation)",
      access: "read",
      input_schema: z.object({}).passthrough(),
      execute: async ({ context }) => this.execute_browser_action(context, async (provider, signal) => ({
        success: true,
        data: provider.list_sessions ? await provider.list_sessions(signal) : { provider: provider.name, sessions: [] },
        message: "browser sessions listed",
      })),
    }),
  } as unknown as Power["actions"];
}

/** 返回浏览器资源的 Agent 配置隔离键。 */
function web_provider_key(context: import("@downcity/city/power").PowerContext): string {
  return JSON.stringify([context.agent.id, context.workspace?.id ?? null]);
}

/** 校验 WebPower 当前公开支持的内建浏览器类型。 */
function assert_supported_config(config: WebPowerConfig | undefined): void {
  for (const key of ["kernel_headless", "kernel_captcha_solver"] as const) {
    if (config?.[key] !== undefined && typeof config[key] !== "boolean") throw new TypeError(`${key} must be a boolean`);
  }
  if (config?.kernel_proxy_mode && !["direct", "default"].includes(config.kernel_proxy_mode)) throw new TypeError("Invalid Kernel proxy mode");
  if (config?.kernel_proxy_mode === "default" && !config.kernel_captcha_solver) throw new TypeError("Kernel default proxy requires CAPTCHA solving to be enabled");
  if (config?.search_provider && !["auto", "tavily", "exa", "deepseek", "context_dev", "disabled"].includes(config.search_provider)) {
    throw new TypeError(`Unsupported Web search provider: ${config.search_provider}`);
  }
  if (config?.document_provider && !["fetch", "firecrawl", "deepseek", "context_dev", "disabled"].includes(config.document_provider)) {
    throw new TypeError(`Unsupported Web document provider: ${config.document_provider}`);
  }
  if (config?.browser_provider && !["local", "cdp", "kernel", "disabled"].includes(config.browser_provider)) {
    throw new TypeError(`Unsupported Web browser provider: ${config.browser_provider}`);
  }
}

/** 根据当前配置选择内建浏览器工厂。 */
function resolve_builtin_browser_factory(
  config: WebPowerConfig,
): BrowserProviderFactory | undefined {
  if (config.browser_provider === "disabled") return undefined;
  if (config.browser_provider === "kernel") return create_kernel_browser_provider;
  return config.browser_provider === "cdp"
    ? create_playwright_browser_provider
    : create_local_browser_provider;
}

/** 创建 Kernel 资源所有者；真正的云浏览器仅在 create_session 时分配。 */
function create_kernel_browser_provider(
  scope: import("@/web/types/WebPower.js").BrowserProviderScope,
): BrowserProvider {
  const config = scope.config;
  const api_key = read_secret(config.kernel_api_key, scope.env.KERNEL_API_KEY);
  if (!api_key) throw new Error("WebPower Kernel browser requires kernel_api_key or KERNEL_API_KEY");
  return new KernelBrowserProvider({
    api_key,
    headless: config.kernel_headless ?? true,
    captcha_solver: config.kernel_captcha_solver ?? false,
    proxy_mode: config.kernel_proxy_mode ?? "direct",
    ...(config.default_url ? { default_url: config.default_url } : {}),
    ...(config.timeout_ms !== undefined ? { timeout_ms: config.timeout_ms } : {}),
    ...(config.max_observation_chars !== undefined ? { max_observation_chars: config.max_observation_chars } : {}),
  });
}

/** 根据当前作用域配置创建 Playwright/CDP Provider。 */
function create_playwright_browser_provider(
  scope: import("@/web/types/WebPower.js").BrowserProviderScope,
): BrowserProvider {
  const config = scope.config;
  if (!config.cdp_url) {
    throw new Error("WebPower Playwright browser requires cdp_url");
  }
  return new PlaywrightBrowserProvider({
    cdp_url: config.cdp_url,
    ...(config.default_url ? { default_url: config.default_url } : {}),
    ...(config.timeout_ms !== undefined ? { timeout_ms: config.timeout_ms } : {}),
    ...(config.max_observation_chars !== undefined
      ? { max_observation_chars: config.max_observation_chars }
      : {}),
  });
}

/** 根据当前作用域配置创建 WebPower 自有本地浏览器。 */
function create_local_browser_provider(
  scope: import("@/web/types/WebPower.js").BrowserProviderScope,
): BrowserProvider {
  const config = scope.config;
  return new LocalBrowserProvider({
    profile_path: `${scope.data_path}/browser/${scope.workspace_id ? Buffer.from(scope.workspace_id).toString("base64url") : "agent"}`,
    ...(config.browser_executable_path
      ? { executable_path: config.browser_executable_path }
      : {}),
    ...(config.default_url ? { default_url: config.default_url } : {}),
    ...(config.timeout_ms !== undefined ? { timeout_ms: config.timeout_ms } : {}),
    ...(config.max_observation_chars !== undefined
      ? { max_observation_chars: config.max_observation_chars }
      : {}),
  });
}

/** 配置值优先于环境变量解析 Provider 密钥。 */
function read_secret(config_value: string | undefined, env_value: string | undefined): string {
  return String(config_value || env_value || "").trim();
}

/** 从 Promise 批量执行结果中提取全部失败原因。 */
function rejected_reasons(results: PromiseSettledResult<unknown>[]): unknown[] {
  return results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason);
}
