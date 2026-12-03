/** Context.dev 网页正文 Provider：请求主内容 Markdown，检查独立输出状态并在本地裁剪正文。 */
import type { WebDocumentProvider, WebOpenInput, WebOpenResult } from "@/web/types/WebPower.js";
import type { ContextDevProviderOptions } from "@/web/types/WebProviderOptions.js";
import type { ContextDevScrapeResponse } from "@/web/types/ContextDevResponse.js";
import { request_context_dev } from "@/web/providers/ContextDevHttp.js";

/** 使用 Context.dev `/v1/web/scrape` 的文档 Provider；与搜索共用 Key。 */
export class ContextDevDocumentProvider implements WebDocumentProvider {
  readonly name = "context_dev";

  constructor(private readonly options: ContextDevProviderOptions) {
    if (!options.api_key.trim()) throw new TypeError("ContextDevDocumentProvider requires api_key");
  }

  async open(input: WebOpenInput): Promise<WebOpenResult> {
    const payload = await request_context_dev<ContextDevScrapeResponse>("scrape", {
      url: input.url,
      formats: { markdown: true },
      sharedParams: { mainContentOnly: true },
    }, this.options);
    const markdown = payload.markdown;
    // HTTP 200 不代表 Markdown 输出成功；失败信息不回显第三方正文。
    if (markdown?.success !== true || typeof markdown.data !== "string") {
      throw new Error("Context.dev returned no successful Markdown output");
    }
    const max_chars = Number.isFinite(input.max_chars)
      ? Math.min(100_000, Math.max(1, Math.floor(input.max_chars ?? 40_000))) : 40_000;
    return {
      provider: this.name,
      url: typeof payload.url === "string" && payload.url.trim() ? payload.url : input.url,
      title: typeof payload.metadata?.title === "string" ? payload.metadata.title : null,
      content: markdown.data.slice(0, max_chars),
    };
  }
}
