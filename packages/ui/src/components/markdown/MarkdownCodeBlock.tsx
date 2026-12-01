/**
 * Markdown 围栏代码的受控呈现。原文直接取自清洗后的 HAST，保留行序与复制语义。
 * 语法引擎只返回主题 CSS 角色；静态、流式与离线导出共用同一结构及明确的就绪标识。
 * 内联 code 继续由 Markdown 管线处理，本组件只替换 pre 节点。
 */
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import type { Element } from "hast";
import type { ThemedToken } from "shiki";
import { use_markdown_translation } from "./markdown_host_context";

/** 解析后的一个完整代码围栏。 */
interface FencedCode {
  /** Markdown 围栏的原始代码，不包括管线自动附加的最后一个换行。 */
  source: string;
  /** 围栏指定的语言标识，空串表示未指定语言。 */
  language: string;
}

/** 标准 pre 元素及 Markdown 管线传入的已清洗节点。 */
type MarkdownPreProps = ComponentProps<"pre"> & {
  /** 已清洗的 HAST pre 节点，只读取其中 code 的文本与语言，不解析任意 HTML。 */
  node?: Element;
};

/** 从标准 pre/code HAST 读取文本，不读取渲染后的 DOM 或反向解析 HTML。 */
function read_fenced_code(node?: Element): FencedCode | undefined {
  const code = node?.children.find((child): child is Element => child.type === "element" && child.tagName === "code");
  if (!code) return undefined;
  const source = code.children.filter((child) => child.type === "text").map((child) => child.value).join("").replace(/\n$/, "");
  const classes = Array.isArray(code.properties.className) ? code.properties.className : [];
  const language = classes.find((value) => typeof value === "string" && value.startsWith("language-"));
  return { source, language: typeof language === "string" ? language.slice(9) : "" };
}

/** 正文与流式代码共用颜色角色；异步分词失败时保留原始可读代码。 */
function FencedCodeBlock({ source, language }: FencedCode) {
  const translate = use_markdown_translation();
  const [highlighted, set_highlighted] = useState<{ /** 产生这些 token 的完整输入身份。 */ key: string; /** 语法分词后的各行。 */ lines: ThemedToken[][] }>();
  const [settled_key, set_settled_key] = useState("");
  const [copied, set_copied] = useState(false);
  const [copy_failed, set_copy_failed] = useState(false);
  const copied_timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const key = JSON.stringify([language, source]);
  const lines = highlighted?.key === key ? highlighted.lines : undefined;

  useEffect(() => {
    let cancelled = false;
    void import("./highlight_markdown_code").then((renderer) => renderer.highlight_markdown_code(source, language))
      .then((tokens) => { if (!cancelled) set_highlighted({ key, lines: tokens }); })
      .catch(() => { /* 原文已可读，高亮失败不替换用户代码或显示内部引擎错误。 */ })
      .finally(() => { if (!cancelled) set_settled_key(key); });
    return () => { cancelled = true; };
  }, [key, language, source]);

  useEffect(() => {
    set_copied(false);
    set_copy_failed(false);
    return () => { if (copied_timer.current) clearTimeout(copied_timer.current); };
  }, [source]);

  /** 复制精确原文；失败留在当前块反馈，不触发下载或其他写入。 */
  async function copy_source() {
    try {
      await navigator.clipboard.writeText(source);
      set_copied(true);
      set_copy_failed(false);
      if (copied_timer.current) clearTimeout(copied_timer.current);
      copied_timer.current = setTimeout(() => set_copied(false), 1600);
    } catch { set_copy_failed(true); }
  }

  const copy_label = translate(copy_failed ? "code.copy_failed" : copied ? "code.copied" : "code.copy");
  return <div data-streamdown="code-block" data-markdown-code-state={settled_key === key ? "ready" : "pending"}>
    <div data-streamdown="code-block-header">
      <span>{language || "text"}</span>
      <div><button type="button" data-streamdown="code-block-copy-button" title={copy_label} aria-label={copy_label} onClick={() => void copy_source()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button></div>
    </div>
    <pre data-streamdown="code-block-body" data-language={language || "text"}><code>{lines
      ? lines.map((line, line_index) => <span key={line_index}>{line.map((token, token_index) => <span key={token_index} style={{ color: token.color }}>{token.content}</span>)}{line_index < lines.length - 1 ? "\n" : null}</span>)
      : source}</code></pre>
    {copy_failed ? <span role="status" className="markdown-code-error">{copy_label}</span> : null}
  </div>;
}

/** Markdown pre 映射；非标准 pre 保留原来的安全节点和属性。 */
export function MarkdownPre({ node, children, ...props }: MarkdownPreProps) {
  const fenced = read_fenced_code(node);
  return fenced ? <FencedCodeBlock {...fenced} /> : <pre {...props}>{children}</pre>;
}
