/**
 * `@downcity/blocks/web` 独立公开入口。
 *
 * 关键点（中文）：汇总 provider-neutral WebBlock 与 Playwright/CDP provider。
 */

export { WebBlock } from "./web/Block.js";
export { PlaywrightBrowserProvider } from "./web/providers/PlaywrightBrowserProvider.js";
export { LocalBrowserProvider } from "./web/providers/LocalBrowserProvider.js";
export { KernelBrowserProvider } from "./web/providers/KernelBrowserProvider.js";
export type { KernelBrowserProviderOptions } from "./web/types/KernelBrowserProvider.js";
export { TavilySearchProvider } from "./web/providers/TavilySearchProvider.js";
export { ExaSearchProvider } from "./web/providers/ExaSearchProvider.js";
export { ContextDevSearchProvider } from "./web/providers/ContextDevSearchProvider.js";
export { ContextDevDocumentProvider } from "./web/providers/ContextDevDocumentProvider.js";
export { DeepSeekSearchProvider } from "./web/providers/DeepSeekSearchProvider.js";
export { DeepSeekDocumentProvider } from "./web/providers/DeepSeekDocumentProvider.js";
export { FetchDocumentProvider } from "./web/providers/FetchDocumentProvider.js";
export { FirecrawlDocumentProvider } from "./web/providers/FirecrawlDocumentProvider.js";
export { SemanticBrowserProviderAdapter } from "./web/providers/SemanticBrowserProviderAdapter.js";
export { ComputerUseBrowserProviderAdapter } from "./web/providers/ComputerUseBrowserProviderAdapter.js";
export { WEB_BLOCK_ACTIONS } from "./web/types/WebBlock.js";
export type {
  BrowserActInput,
  BrowserAction,
  BrowserCloseSessionInput,
  BrowserCreateSessionInput,
  BrowserElementReference,
  BrowserExtractInput,
  BrowserExtractResult,
  BrowserListSessionsResult,
  BrowserObservation,
  BrowserObserveInput,
  BrowserProvider,
  BrowserProviderFactory,
  BrowserProviderScope,
  BrowserSemanticActInput,
  BrowserSemanticExtractInput,
  BrowserSessionSummary,
  WebOpenInput,
  WebOpenResult,
  WebDocumentProvider,
  WebBlockActionName,
  WebBlockOptions,
  WebBlockConfig,
  WebBlockStatusResult,
  WebSearchInput,
  WebSearchItem,
  WebSearchResult,
  WebSearchProvider,
} from "./web/types/WebBlock.js";
export type {
  WebCapability,
  WebPageCapabilityStatus,
  WebPageSession,
  WebPageSessionsResult,
  WebPageSnapshot,
} from "./web/types/WebPage.js";
export type {
  WebConfigPatch,
  WebConfigTestInput,
  WebConfigTestResult,
  WebConfigView,
} from "./web/types/WebBlockConfig.js";
export type { PlaywrightBrowserProviderOptions } from "./web/types/PlaywrightBrowserProvider.js";
export type {
  ContextDevProviderOptions,
  DeepSeekProviderOptions,
  ExaSearchProviderOptions,
  FetchDocumentProviderOptions,
  FirecrawlDocumentProviderOptions,
  LocalBrowserProviderOptions,
  TavilySearchProviderOptions,
  WebHttpProviderOptions,
} from "./web/types/WebProviderOptions.js";
export type { SemanticBrowserProviderAdapterOptions } from "./web/types/SemanticBrowserProviderAdapter.js";
export type {
  ComputerUseBrowserProviderAdapterOptions,
  ComputerUseBrowserProviderMethods,
  ComputerUseBrowserRunInput,
} from "./web/types/ComputerUseBrowserProviderAdapter.js";
