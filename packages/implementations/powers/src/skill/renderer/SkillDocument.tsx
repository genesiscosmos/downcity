/**
 * Skill 共用阅读视图：标题独立，描述与元数据分别使用主题浅底容器，正文共用阅读列。
 * 常用属性默认可见，其他元数据、来源和使用信息在容器内部折叠，字段保留纯文本与原始层级。
 */
import { Fragment, useMemo, type ReactNode } from "react";
import type { PowerRendererUi } from "@downcity/city/power/react";
import { parse_skill_document, type SkillMetadataField } from "./SkillDocumentModel.js";

/** Skill 文档阅读所需内容与宿主 UI。 */
interface SkillDocumentProps {
  /** 宿主注入的统一语义组件与 UI 服务。 */
  readonly ui: PowerRendererUi;
  /** 完整 SKILL.md 原文，包含可选 YAML 头部。 */
  readonly content: string;
  /** 缺少有效 name 时展示的资源名称。 */
  readonly fallback_name: string;
  /** 缺少有效 description 时展示的资源描述。 */
  readonly fallback_description?: string;
  /** 阅读入口的可选操作，例如读取失败后的重试。 */
  readonly actions?: ReactNode;
  /** 宿主提供的来源路径、使用者等只读字段，与其余元数据合并展示。 */
  readonly details?: readonly SkillMetadataField[];
}

/** 元数据定义列表的输入，递归保留集合层级。 */
interface MetadataFieldsProps {
  /** 当前层级的有序字段列表。 */
  readonly fields: readonly SkillMetadataField[];
}

/** 描述与信息共用主题背景、圆角及内边距，所有宿主入口采用相同几何。 */
const document_surface_style = { minWidth: 0, background: "var(--surface-subtle)", borderRadius: "var(--radius-surface, .75rem)", padding: "1rem 1.25rem" };

/** 两列字段在窄窗口内保持收缩，长值和原始换行始终可见。 */
function Metadata_fields({ fields }: MetadataFieldsProps) {
  return <dl style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 3fr)", gap: ".5rem 1rem", margin: 0, fontSize: "var(--text-xs, .75rem)", lineHeight: 1.75 }}>
    {fields.map((field, index) => <Fragment key={`${index}:${field.label}`}>
      <dt style={{ minWidth: 0, overflowWrap: "anywhere", fontWeight: 400, color: "var(--muted-foreground)", gridColumn: field.children ? "1 / -1" : undefined }}>{field.label}</dt>
      <dd style={{ minWidth: 0, margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", gridColumn: field.children ? "1 / -1" : undefined, paddingLeft: field.children ? ".75rem" : undefined }}>
        {field.children ? <Metadata_fields fields={field.children} /> : field.value === "" ? '""' : field.value}
      </dd>
    </Fragment>)}
  </dl>;
}

/** 分离 YAML 与 Markdown，所有元数据值作为纯文本呈现。 */
export function Skill_document({ ui, content, fallback_name, fallback_description, actions, details = [] }: SkillDocumentProps) {
  const { Markdown, Callout, CodeBlock, EmptyState } = ui.components;
  const document = useMemo(() => parse_skill_document(content), [content]);
  const description = document.description ?? fallback_description;
  const summary = document.summary.filter((field) => !field.children && field.value?.trim());
  const metadata = [...document.summary.filter((field) => field.children || !field.value?.trim()), ...document.metadata, ...details];
  const labels: Record<string, string> = { author: "作者", version: "版本", license: "许可证" };
  return <article data-skill-document="" style={{ width: "100%", maxWidth: "56rem", minWidth: 0, marginInline: "auto", display: "flex", flexDirection: "column", gap: "2rem" }}>
    <header style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "1rem", minWidth: 0 }}>
        <h1 style={{ flex: 1, minWidth: 0, margin: 0, fontSize: "var(--text-2xl, 1.5rem)", fontWeight: 600, lineHeight: 1.4, overflowWrap: "anywhere" }}>{document.name ?? fallback_name}</h1>
        {actions ? <div style={{ flexShrink: 0 }}>{actions}</div> : null}
      </div>
      {description ? <section data-skill-description="" aria-label="Skill 描述" className="dc-rounded" style={document_surface_style}>
        <p style={{ margin: 0, fontSize: "var(--text-sm, .875rem)", lineHeight: 1.8, color: "var(--foreground)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{description}</p>
      </section> : null}
      {summary.length || metadata.length || document.invalid_yaml !== undefined ? <section data-skill-metadata="" aria-label="Skill 信息" className="dc-rounded" style={document_surface_style}>
        {summary.length ? <div aria-label="Skill 概况"><Metadata_fields fields={summary.map((field) => ({ ...field, label: labels[field.label] ?? field.label }))} /></div> : null}
        {metadata.length || document.invalid_yaml !== undefined ? <details style={{ marginTop: summary.length ? "1rem" : 0 }}>
          <summary style={{ width: "fit-content", cursor: "pointer", fontSize: "var(--text-xs, .75rem)", lineHeight: 1.75, color: "var(--muted-foreground)" }}>更多信息</summary>
          <div style={{ minWidth: 0, paddingTop: "1rem" }}>
            {document.invalid_yaml !== undefined ? <div style={{ display: "flex", flexDirection: "column", gap: ".75rem", marginBottom: metadata.length ? "1rem" : 0 }}><Callout tone="warning">元数据无法解析为 YAML 字段，请检查原文。</Callout><CodeBlock>{document.invalid_yaml}</CodeBlock></div> : null}
            {metadata.length ? <Metadata_fields fields={metadata} /> : null}
          </div>
        </details> : null}
      </section> : null}
    </header>
    <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>{document.body.trim() ? <Markdown text={document.body} /> : <EmptyState title="Skill 正文为空" size="compact" />}</div>
  </article>;
}
