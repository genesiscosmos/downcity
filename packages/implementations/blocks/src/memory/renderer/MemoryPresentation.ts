/** Memory 列表预览与可读时间、范围投影；Agreement 列表名称不生成独立标题。 */
import type { MemoryRecord, MemoryScopeType } from "../types/MemoryRecord.js";

/** Markdown 摘要不渲染富节点或来源中的指令。 */
export function memory_preview(text: string): string {
  return text.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1 ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]/g, "").replace(/\s+/g, " ").trim();
}

/** Knowledge 使用真实标题，Agreement 从正文第一句取最多 72 个字符的展示名称。 */
export function memory_title(record: MemoryRecord): string {
  if (record.kind === "knowledge") return record.title;
  const plain = memory_preview(record.content);
  const sentence = plain.match(/^.*?(?:[。！？]|[.!?](?:\s|$)|$)/u)?.[0].trim() || plain;
  const characters = Array.from(sentence);
  return characters.length > 72 ? `${characters.slice(0, 72).join("")}…` : sentence || "持续约定";
}

/** 日期无效时保留原文，避免异常外部数据阻断整个列表。 */
export function memory_time(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** 范围名称仅表达归属，不改变读取或编辑权限。 */
export function memory_scope_label(scope: MemoryScopeType): string {
  return { user: "用户", agent: "Agent 私有", workspace: "项目" }[scope];
}
