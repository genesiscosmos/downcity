/**
 * 将有序文本与行内原子节点合成为一份 Markdown，并在解析后恢复节点。
 * 标记只用于当前文档，不写入 canonical parts；避开原文中的私用区字符，防止正文冒充节点。
 * 此模块不依赖 React，阅读器与编辑器可共用同一套边界规则。
 */

/** 一份 Markdown 原文及其受信任的行内节点。 */
export interface InlineMarkdown<T> {
  /** 按输入顺序拼合的 Markdown，原子位置使用无 Markdown 语义的临时标记。 */
  text: string;
  /** 当前文档专用的标记前缀；保证不出现在任何输入文本中。 */
  prefix: string;
  /** 按标记索引保存的原始节点，不从 Markdown 中读取或构造节点。 */
  atoms: T[];
}

/** 不添加空格或换行，只有原文负责表达段落、列表与显式换行。 */
export function compose_inline_markdown<T>(parts: readonly (string | { /** 当前原子节点的受信任值。 */ atom: T })[]): InlineMarkdown<T> {
  const source = parts.filter((part): part is string => typeof part === "string").join("");
  let prefix = "\uE000";
  while (source.includes(prefix)) prefix += "\uE000";
  const atoms: T[] = [];
  const text = parts.map(part => {
    if (typeof part === "string") return part;
    const index = atoms.push(part.atom) - 1;
    return `${prefix}${index}\uE001`;
  }).join("");
  return { text, prefix, atoms };
}

/** 仅展开当前文档实际持有的完整标记；其他文本保持原样。 */
export function split_inline_markdown<T>(text: string, document: InlineMarkdown<T>): (string | { /** 标记对应的原始节点。 */ atom: T })[] {
  const pattern = new RegExp(`${document.prefix}(\\d+)\uE001`, "gu");
  const parts: (string | { /** 标记对应的原始节点。 */ atom: T })[] = [];
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const index = Number(match[1]);
    if (index >= document.atoms.length) continue;
    if (match.index > offset) parts.push(text.slice(offset, match.index));
    parts.push({ atom: document.atoms[index] });
    offset = match.index + match[0].length;
  }
  if (offset < text.length) parts.push(text.slice(offset));
  return parts;
}
