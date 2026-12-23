/** Markdown 图片源提取：内联、尖括号地址、引用图片；忽略围栏与行内代码，不解析脚本或请求资源。 */
export function collect_markdown_images(markdown: string): string[] {
  const text = markdown.replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[^\n]*(?=\n|$)|$)/g, "\n").replace(/(`+)[\s\S]*?\1/g, "");
  const references = new Map<string, string>();
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const unescape = (value: string) => value.replace(/\\([\\()[\]<> ])/g, "$1").replace(/&amp;/g, "&");
  for (const match of text.matchAll(/^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))/gm)) references.set(normalize(match[1]!), unescape(match[2] ?? match[3]!));
  const result: string[] = [];
  for (const match of text.matchAll(/(?<!\\)!\[((?:\\.|[^\]\\])*)\]/g)) {
    let index = match.index! + match[0].length;
    if (text[index] === "(") {
      index += 1;
      while (/\s/.test(text[index] ?? "") && index < text.length) index += 1;
      if (text[index] === "<") {
        const end = text.indexOf(">", index + 1);
        if (end >= 0) result.push(unescape(text.slice(index + 1, end)));
      } else {
        const start = index;
        let depth = 0;
        for (; index < text.length; index += 1) {
          if (text[index] === "\\") { index += 1; continue; }
          if (text[index] === "(") depth += 1;
          if (text[index] === ")") { if (!depth) break; depth -= 1; }
          if (/\s/.test(text[index]!) && !depth) break;
        }
        if (index > start) result.push(unescape(text.slice(start, index)));
      }
    } else {
      const explicit = /^\[([^\]]*)\]/.exec(text.slice(index));
      const source = references.get(normalize(explicit?.[1] || match[1]!));
      if (source) result.push(source);
    }
  }
  return result;
}
