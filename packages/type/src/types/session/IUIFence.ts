/** 原生 IUI 围栏协议。仅解包 Agent 流识别的独立块，不在通用 Markdown 中查找或执行源码。 */
const opening = /^(`{3,})iui[\t ]*\r?\n/;

/** 检查末行，四反引号外层允许内嵌 SDK 的 iui-js 块。 */
function closing_index(markdown: string, length: number): number {
  const end = markdown.replace(/\r?\n$/, '');
  const start = end.lastIndexOf('\n') + 1;
  const line = end.slice(start).trimEnd();
  return line.length >= length && /^`+$/.test(line) ? start : -1;
}

/** 未闭合的流只允许预览，中断或模型提前停止不能提交。 */
export function is_closed_iui_fence(markdown: string): boolean {
  const match = opening.exec(markdown);
  return !!match && closing_index(markdown, match[1].length) >= match[0].length;
}

/** 把顶部 const 声明转换为 SDK 已有逻辑块，预览和正式发布共用同一份源码。 */
export function iui_fence_source(markdown: string): string {
  const match = opening.exec(markdown);
  if (!match) return '';
  const end = closing_index(markdown, match[1].length);
  const raw = markdown.slice(match[0].length, end < 0 ? undefined : end).replace(/\r\n/g, '\n');
  // 末行仍可能成为外层结束标记。内层 SDK 围栏在收到换行后才确定属于正文。
  const body = (end < 0 ? raw.replace(/(?:^|\n)`+[\t ]*\r?$/, '') : raw).trim();
  if (end < 0 && 'const'.startsWith(body)) return '';
  if (!/^const\s/.test(body)) return body;
  const jsx = body.search(/^<[A-Z]/m);
  // 看到首个组件再封闭脚本，否则每次追加声明都会移动结束标记，破坏前缀身份。
  if (end < 0 && jsx < 0) return '';
  const declarations = jsx < 0 ? body : body.slice(0, jsx).trimEnd();
  return '```iui-js\n' + declarations + '\n```' + (jsx < 0 ? '' : '\n\n' + body.slice(jsx));
}
