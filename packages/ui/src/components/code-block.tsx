"use client";

/**
 * Downcity CodeBlock 代码展示组件。
 *
 * 关键说明（中文）
 * - 接收普通代码文本或构建期高亮后的 React children。
 * - 只负责代码块布局与复制交互，不在浏览器中加载语法高亮引擎。
 */

import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { DowncityCodeBlockProps } from "../types/components";
import { cn } from "../lib/utils";

/** 未经构建期高亮的短代码只消费所属主题 code-* 语义，不引入浏览器高亮引擎。 */
function render_fallback_highlight(code: string) {
  const token_pattern = /(\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b(?:import|from|export|return|function|const|let|type|interface|extends|if|else|async|await|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|\b[A-Z][A-Za-z0-9_$]*\b|\b[A-Za-z_$][A-Za-z0-9_$]*(?=\s*\())/g;
  return code.split(token_pattern).filter(Boolean).map((token, token_index) => <span key={token_index} className={token.startsWith("//") ? "text-code-comment italic" : /^("|'|`)/.test(token) ? "text-code-string" : /^(import|from|export|return|function|const|let|type|interface|extends|if|else|async|await|true|false|null|undefined)$/.test(token) ? "text-code-keyword" : /^\d/.test(token) ? "text-code-number" : /^[A-Z]/.test(token) ? "text-code-type" : /^[A-Za-z_$]/.test(token) ? "text-code-function" : undefined}>{token}</span>);
}

function code_block({
  children,
  className,
  code,
  language,
  label,
  variant = "default",
  show_header = variant !== "plain",
  "data-raw": data_raw,
  "data-language": data_language,
  style,
  ...props
}: DowncityCodeBlockProps) {
  const [copy_state, set_copy_state] = useState<"idle" | "pending" | "copied" | "error">("idle");
  const copy_pending = useRef(false);
  const copy_revision = useRef(0);
  const raw_code = code ?? data_raw ?? "";
  const resolved_language = language ?? data_language;
  useEffect(() => {
    copy_revision.current += 1;
    copy_pending.current = false;
    set_copy_state("idle");
    return () => { copy_revision.current += 1; };
  }, [raw_code]);
  useEffect(() => {
    if (copy_state !== "copied") return;
    const reset_timer = window.setTimeout(() => set_copy_state("idle"), 1800);
    return () => window.clearTimeout(reset_timer);
  }, [copy_state]);

  const copy_code = async () => {
    if (!raw_code || copy_pending.current) return;
    const revision = copy_revision.current;
    copy_pending.current = true;
    set_copy_state("pending");
    try {
      await navigator.clipboard.writeText(raw_code);
      if (revision === copy_revision.current) set_copy_state("copied");
    } catch {
      if (revision === copy_revision.current) set_copy_state("error");
    } finally {
      if (revision === copy_revision.current) copy_pending.current = false;
    }
  };
  const copy_label = copy_state === "copied" ? "Copied" : copy_state === "error" ? "Unable to copy; try again" : "Copy code";

  return (
    <div
      data-slot="code-block"
      className="dc-code-preview"
      data-variant={variant}
      data-header-hidden={!show_header || undefined}
    >
      {show_header ? <div className="dc-code-preview-header">
        <span className="dc-code-preview-label">
          {label ?? resolved_language ?? "code"}
        </span>
        {raw_code ? (
          <button
            type="button"
            onClick={() => void copy_code()}
            aria-label={copy_label}
            title={copy_label}
            disabled={copy_state === "pending"}
            data-copy-state={copy_state}
            className="dc-code-preview-copy"
          >
            {copy_state === "copied" ? <CheckIcon /> : <CopyIcon />}
          </button>
        ) : null}
        <span className="sr-only" role="status">{copy_state === "copied" ? "Code copied" : copy_state === "error" ? "Unable to copy code" : ""}</span>
      </div> : null}
      <pre
        data-language={resolved_language}
        className={cn(
          "dc-code-preview-body",
          className,
        )}
        style={{ ...style, backgroundColor: "transparent" }}
        {...props}
      >
        {children ?? (variant === "plain" ? raw_code : <code>{render_fallback_highlight(raw_code)}</code>)}
      </pre>
    </div>
  );
}

export { code_block as CodeBlock };
