/** Markdown 阅读策略：静态文档按需排版，频繁更新的消息限制解析量。 */
import type { MarkdownViewProps } from "./markdown_view_types";

/** 嵌入和流式内容的解析上限，也是静态文档启用分段排版的阈值。 */
export const MARKDOWN_LONG_TEXT_THRESHOLD = 128 * 1024;

/** Markdown 单行允许解析的最大字符数。 */
export const MARKDOWN_MAX_LINE_CHARACTERS = 64 * 1024;

/**
 * 仅静态文档可超过消息的总长度上限。整篇解析保留跨段引用、脚注和标题锚点，
 * 长文档的屏外排版交给浏览器。所有模式均线性检查单行长度，不分配行数组。
 */
export function resolve_markdown_rendering(
  text: string,
  layout: NonNullable<MarkdownViewProps["layout"]>,
  mode: NonNullable<MarkdownViewProps["mode"]>,
): "plain" | "standard" | "long-document" {
  const long = text.length > MARKDOWN_LONG_TEXT_THRESHOLD;
  if (long && (layout !== "document" || mode !== "static")) return "plain";

  let line_length = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 10 || code === 13) {
      line_length = 0;
      continue;
    }

    line_length += 1;
    if (line_length > MARKDOWN_MAX_LINE_CHARACTERS) return "plain";
  }

  return long ? "long-document" : "standard";
}
