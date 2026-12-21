/** MarkdownView 自有节点映射；稳定引用保证流式内容的 memo 边界。 */
import type { PropsWithChildren } from "react";
import type { StreamdownProps } from "streamdown";
import { MarkdownImage } from "./MarkdownImage";
import { MarkdownPre } from "./MarkdownCodeBlock";
import { SvgDiagram } from "./SvgDiagram";
import { MermaidDiagram } from "./mermaid/MermaidDiagram";

/** rehype 将围栏源码写入文本子节点，仅在 Markdown 边界将其还原为字符串。 */
function MarkdownMermaid({ children }: PropsWithChildren) {
  const source = Array.isArray(children) ? children.filter(child => typeof child === "string").join("") : children;
  return typeof source === "string" ? <MermaidDiagram source={source} /> : null;
}

/** 自定义图表标签由清洗后的代码围栏转换产生，其他节点沿用 Streamdown。 */
export const markdown_components = {
  "mermaid-diagram": MarkdownMermaid,
  "svg-diagram": SvgDiagram,
  img: MarkdownImage,
  pre: MarkdownPre,
} as unknown as NonNullable<StreamdownProps["components"]>;
