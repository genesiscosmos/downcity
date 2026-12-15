/**
 * SystemPromptAssets：system 域静态提示词资产。
 *
 * 关键点（中文）
 * - prompt 文本真实来源是 `*.ts.txt`，build 时自动生成对应 TS 模块。
 * - 这里负责统一做 `trim()`，保证运行时行为稳定。
 */

import type { SessionDescriptor } from "@downcity/type";
import core_text from "@/model/prompts/assets/core.prompt.js";
import desktop_chat from "@/model/prompts/assets/desktop-chat.prompt.js";
import document from "@/model/prompts/assets/document.prompt.js";

/** 只有桌面对话支持独立文章；其他入口继续使用文档交付规则。 */
export function core_system_prompt(session: Pick<SessionDescriptor, "type" | "kind">): string {
  const delivery = session.type === "chat" && session.kind === "desktop" ? desktop_chat : document;
  return `${core_text.trim()}\n\n${delivery.trim()}`;
}
