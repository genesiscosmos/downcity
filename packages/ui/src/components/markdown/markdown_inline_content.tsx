/**
 * 用户消息专用的行内节点桥梁：Markdown 负责块结构，受信任的 React 节点只在清洗后回填。
 * Context 限于当前阅读器，不开放 MarkdownView 的公共插件或节点映射接口。
 */
import { createContext, useContext, type ReactNode } from "react";
import type { Element, Root, RootContent } from "hast";
import { split_inline_markdown, type InlineMarkdown } from "../../lib/inline-markdown";

/** 当前用户正文的节点快照；普通文档与 Agent Markdown 不提供此 Context。 */
export const MarkdownInlineContext = createContext<InlineMarkdown<ReactNode> | undefined>(undefined);

/** 自定义标签只从当前 Context 读取节点，HTML 属性不能创建或替换引用。 */
export function MarkdownInlineAtom({ node }: { /** 清洗后由内部插件生成的元素。 */ node?: Element }) {
  const content = useContext(MarkdownInlineContext);
  const index = Number(node?.properties.atomIndex);
  return <span className="user-message-inline-atom">{content?.atoms[index]}</span>;
}

/** 插件缓存仅接收可序列化的标记元数据，实际 React 节点由 Context 提供。 */
interface InlineMarkerOptions {
  /** 当前文档专用的标记前缀，由 compose_inline_markdown 生成。 */
  prefix: string;
  /** 当前文档持有的节点数量，用于排除没有对应节点的标记。 */
  atom_count: number;
}

/** 为静态用户消息保留软换行，并在已有硬换行后略过 HAST 自动补充的换行字符。 */
export function rehype_inline_content({ prefix, atom_count }: InlineMarkerOptions) {
  // 复用标记拆分逻辑，仅持有节点索引；缓存的解析器不会保留任何 React 节点。
  const markers: InlineMarkdown<number> = { text: "", prefix, atoms: Array.from({ length: atom_count }, (_, index) => index) };
  return (tree: Root) => {
    function visit(parent: Root | Element, preserve_lines = false): void {
      if (parent.type === "element") {
        if (parent.tagName === "pre" || parent.tagName === "code") return;
        if (["p", "h1", "h2", "h3", "h4", "h5", "h6"].includes(parent.tagName)) preserve_lines = true;
        // 紧凑列表项直接持有行内文本；松散列表与嵌套列表间的 HAST 换行只负责分隔块。
        if (parent.tagName === "li") preserve_lines = !parent.children.some(child => child.type === "element" && ["p", "ul", "ol", "pre", "blockquote"].includes(child.tagName));
      }
      const children = parent.children;
      parent.children = children.flatMap((child, index): RootContent[] => {
        if (child.type === "element") {
          visit(child, preserve_lines);
          return [child];
        }
        if (child.type !== "text") return [child];
        const previous = children[index - 1];
        const value = preserve_lines && previous?.type === "element" && previous.tagName === "br"
          ? child.value.replace(/^\n/u, "") : child.value;
        return split_inline_markdown(value, markers).flatMap((part): RootContent[] => {
          if (typeof part !== "string") return [{ type: "element", tagName: "downcity-inline-atom", properties: { atomIndex: part.atom }, children: [] }];
          if (!preserve_lines) return [{ type: "text", value: part }];
          return part.split("\n").flatMap((line, line_index): RootContent[] => [
            ...(line_index ? [{ type: "element" as const, tagName: "br", properties: {}, children: [] }] : []),
            { type: "text", value: line },
          ]);
        });
      }) as typeof parent.children;
    }
    visit(tree);
  };
}
