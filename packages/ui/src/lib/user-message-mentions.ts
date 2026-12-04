/** 从 canonical 相邻正文与身份上下文中恢复提及，不把普通 @名称 识别为 Agent。 */
import type { SessionUserMessagePart } from "@downcity/type";
import type { ChatInputMember } from "../types/chat-input";
import { escape_markdown_text } from "./chat-document-projection";

/** 只有身份数据有效且前一个正文以投影名称结尾时，才恢复对应的原子节点。 */
export function read_user_message_mention(parts: readonly SessionUserMessagePart[], index: number): {
  /** 提及时保存的稳定身份与可选头像。 */ agent: ChatInputMember;
  /** 胶囊替代的精确 Markdown 后缀，避免重复显示名称。 */ text: string;
} | undefined {
  const part = parts[index];
  const previous = parts[index - 1];
  if (part?.type !== "context" || part.tag !== "agent_mention" || previous?.type !== "text") return;
  try {
    const value: unknown = JSON.parse(part.context);
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const { agent_id, name, avatar_url } = value as Record<string, unknown>;
    if (typeof agent_id !== "string" || !agent_id.trim() || typeof name !== "string" || !name) return;
    const text = `@${escape_markdown_text(name)}`;
    if (!previous.text.endsWith(text)) return;
    return { agent: { agent_id, name, ...(typeof avatar_url === "string" && avatar_url ? { avatar_url } : {}) }, text };
  } catch { return; }
}
