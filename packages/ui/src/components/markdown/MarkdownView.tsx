/**
 * 统一 Markdown 阅读组件：拥有渲染、主题排版与阅读布局。
 * 业务不能注入插件或任意字体样式；平台能力与受控字号档位由 MarkdownViewProvider 接入。
 */
import { Fragment, memo, useContext, useMemo, type CSSProperties, type ComponentProps } from "react";
import { Streamdown, type ControlsConfig } from "streamdown";
import { cn } from "../../lib/utils";
import { MarkdownStreamingProvider } from "./markdown_stream_context";
import { MarkdownDocumentContext } from "./markdown_document_context";
import { use_markdown_export } from "./markdown_export_context";
import { markdown_components } from "./markdown_components";
import { handle_markdown_anchor_click } from "./markdown_anchors";
import { markdown_rehype_plugins, markdown_remark_plugins } from "./markdown_plugins";
import { resolve_markdown_rendering } from "./markdown_render_limits";
import { normalize_markdown_math } from "./normalize_markdown_math";
import type { MarkdownViewProps } from "./markdown_view_types";
import { use_markdown_text_size } from "./markdown_host_context";
import { get_markdown_text_size } from "./markdown_text_size";
import { MarkdownInlineAtom, MarkdownInlineContext, rehype_inline_content } from "./markdown_inline_content";
import { split_inline_markdown } from "../../lib/inline-markdown";

/** 图表由组件自有实现管理；代码保留复制，表格不生成导出工具栏。 */
const markdown_controls: ControlsConfig = { code: true, table: false, mermaid: false };

/** 用户行内节点映射保持稳定；节点值通过当前阅读器的 Context 更新。 */
const inline_components = { ...markdown_components, "downcity-inline-atom": MarkdownInlineAtom };

/** 静态与流式内容使用同一排版；超限文本安全降级仍保留阅读布局。 */
export const MarkdownView = memo(function markdown_view({ text, mode = "static", layout = "document", document_url, class_name, heavy = false }: MarkdownViewProps) {
  const inline_content = useContext(MarkdownInlineContext);
  const inline_prefix = inline_content?.prefix;
  const inline_atom_count = inline_content?.atoms.length ?? 0;
  // Streamdown 序列化插件参数生成缓存键，React 节点只能通过 Context 传递。
  const rehype_plugins = useMemo<NonNullable<ComponentProps<typeof Streamdown>["rehypePlugins"]>>(() => inline_prefix !== undefined
    ? [...markdown_rehype_plugins, [rehype_inline_content, { prefix: inline_prefix, atom_count: inline_atom_count }]]
    : markdown_rehype_plugins, [inline_prefix, inline_atom_count]);
  const export_mode = use_markdown_export();
  const inherited_size = use_markdown_text_size();
  const text_size = layout === "embedded" ? inherited_size : "medium";
  // Streamdown 的 memo 只比较原文和渲染模式；字号写在自有布局节点，保证纯设置更新即时生效。
  const layout_style = { "--markdown-text-size": get_markdown_text_size(text_size) } as CSSProperties;
  const prepared = useMemo(() => {
    const rendering = resolve_markdown_rendering(text, layout, mode);
    return { rendering, text: rendering === "plain" ? text : normalize_markdown_math(text) };
  }, [text, layout, mode]);
  const plain = prepared.rendering === "plain";
  const defer_layout = prepared.rendering === "long-document" && !export_mode;

  return <div className={cn("markdown-view-layout", class_name)} style={layout_style} data-markdown-layout={layout} data-markdown-defer-layout={defer_layout ? "" : undefined} data-markdown-heavy={heavy ? "" : undefined} data-markdown-export={export_mode ? "" : undefined} data-markdown-document-url={document_url} onClick={handle_markdown_anchor_click}>
    <MarkdownDocumentContext.Provider value={document_url}>
      <MarkdownStreamingProvider value={!plain && mode === "streaming"}>
        {plain ? <div className="markdown-view markdown-view-plain" data-markdown-fallback="plain">{inline_content ? split_inline_markdown(prepared.text, inline_content).map((part, index) => <Fragment key={index}>{typeof part === "string" ? part : part.atom}</Fragment>) : prepared.text}</div> :
          <Streamdown className="markdown-view" controls={markdown_controls} components={inline_content ? inline_components : markdown_components} mode={mode} rehypePlugins={rehype_plugins} remarkPlugins={markdown_remark_plugins}>
            {prepared.text}
          </Streamdown>}
      </MarkdownStreamingProvider>
    </MarkdownDocumentContext.Provider>
  </div>;
});
