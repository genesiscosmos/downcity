/**
 * TUI 文本处理工具。
 */

import { stripVTControlCharacters } from "node:util";
import { t } from "@/shared/CliLocale.js";

/** 进入标题栏和列表的名称只能是普通单行文本。 */
export function display_text(text?: string | null): string {
  return singleLine(stripVTControlCharacters(text ?? "").replace(/\p{Cc}/gu, " "));
}

/** 对话中不把后备路由 ID 当作姓名。 */
export function chat_agent_name(id: string, name?: string): string {
  const label = display_text(name);
  return label && label !== id ? label : "Agent";
}

/** 无标题时优先用已有预览辨认会话，ID 只负责搜索和选中。 */
export function session_list_title(title?: string | null, preview?: string | null): string {
  return display_text(title) || display_text(preview) || t({ zh: "未命名会话", en: "Untitled" });
}

/**
 * 将多行文本压缩为单行。
 *
 * @param text 原始文本。
 * @returns 单行文本。
 */
export function singleLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}
