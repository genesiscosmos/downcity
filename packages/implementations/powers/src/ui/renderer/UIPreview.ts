/** 仅解码工具参数中的 IUI 源码前缀，完整块识别与编译留给 Desktop。 */
import { create_iui_view } from "../ViewProtocol.js";
import type { SessionAgentToolPart, SessionViewContent } from "@downcity/type";

/** 读取 JSON 字符串前缀，保留不完整 escape 之前的已确定内容，不补全结构。 */
function read_string(text: string, start: number): {
  /** 已经完整解码的字符串前缀。 */
  value: string;
  /** 消费完当前字符串后的索引。 */
  end: number;
  /** 已收到字符串结束引号，可作为完整的动作标识。 */
  closed: boolean;
} {
  let index = start + 1;
  let safe_end = index;
  for (; index < text.length; index += 1) {
    if (text[index] === '"') return { value: JSON.parse(text.slice(start, index + 1)), end: index + 1, closed: true };
    if (text[index] === "\\") {
      const length = text[index + 1] === "u" ? 6 : 2;
      if (index + length > text.length) break;
      index += length - 1;
    }
    safe_end = index + 1;
  }
  // Unicode 代理对可能分两次到达，暂不投递孤立的高代理项。
  const value = JSON.parse(text.slice(start, safe_end) + '"') as string;
  return { value: value.replace(/[\uD800-\uDBFF]$/, ""), end: text.length, closed: false };
}

/** 只读识别根 action 和 args.content，避免用正则误匹配字符串正文。 */
export function preview_ui_tool(tool: SessionAgentToolPart): SessionViewContent | null {
  if (tool.tool_name !== "ui" || !["input-streaming", "ready", "running"].includes(tool.state)) return null;
  if (tool.detail === "summary") return tool.preview ?? null;
  const text = tool.input_text ?? JSON.stringify(tool.input ?? {});
  if (text.length > 300 * 1024) return null;
  let depth = 0;
  let key = "";
  let action = "";
  let content = "";
  try {
    for (let index = 0; index < text.length;) {
      const character = text[index];
      if (character === '"') {
        const token = read_string(text, index);
        let next = token.end;
        while (/\s/.test(text[next] ?? "") && next < text.length) next += 1;
        if (text[next] === ":") key = token.value;
        else {
          if (depth === 1 && key === "action" && token.closed) action = token.value;
          if (depth === 2 && key === "content") content = token.value;
          key = "";
        }
        index = token.end;
      } else {
        if (character === "{") {
          if (depth > 1 || (depth === 1 && key !== "args")) return null;
          depth += 1;
          key = "";
        } else if (character === "}") {
          depth -= 1;
          if (depth < 0 || (depth === 0 && text.slice(index + 1).trim())) return null;
        } else if (!/[\s:,]/.test(character)) return null;
        index += 1;
      }
    }
    if (action !== "show" || !content.trim()) return null;
    return create_iui_view(content, "正在生成可视化…");
  } catch { return null; }
}
