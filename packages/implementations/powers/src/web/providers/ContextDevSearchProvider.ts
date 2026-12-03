/** Context.dev 搜索 Provider：映射查询、结果数量和域名过滤，保留服务端排序与摘要。 */
import type { WebSearchInput, WebSearchProvider, WebSearchResult } from "@/web/types/WebPower.js";
import type { ContextDevProviderOptions } from "@/web/types/WebProviderOptions.js";
import type { ContextDevSearchItem, ContextDevSearchResponse } from "@/web/types/ContextDevResponse.js";
import { request_context_dev } from "@/web/providers/ContextDevHttp.js";

/** 使用 Context.dev `/v1/web/search` 的搜索 Provider；必须显式配置 Key。 */
export class ContextDevSearchProvider implements WebSearchProvider {
  readonly name = "context_dev";

  constructor(private readonly options: ContextDevProviderOptions) {
    if (!options.api_key.trim()) throw new TypeError("ContextDevSearchProvider requires api_key");
  }

  async search(input: WebSearchInput): Promise<WebSearchResult> {
    const limit = Number.isFinite(input.limit)
      ? Math.min(100, Math.max(1, Math.floor(input.limit ?? 10))) : 10;
    const payload = await request_context_dev<ContextDevSearchResponse>("search", {
      query: input.query,
      numResults: limit,
      ...(input.domains?.length ? { includeDomains: input.domains } : {}),
    }, this.options);
    if (!Array.isArray(payload.results)) throw new Error("Context.dev returned no search results list");
    return {
      provider: this.name,
      items: payload.results
        .filter((item): item is ContextDevSearchItem => !!item && typeof item === "object" && !Array.isArray(item)
          && typeof item.url === "string" && !!item.url.trim())
        .slice(0, limit)
        .map((item) => ({
          url: item.url,
          title: typeof item.title === "string" ? item.title : null,
          snippet: typeof item.description === "string" ? item.description : null,
          // Context.dev 的 relevance 是等级，不把它伪装成数值分数。
          score: null,
        })),
    };
  }
}
