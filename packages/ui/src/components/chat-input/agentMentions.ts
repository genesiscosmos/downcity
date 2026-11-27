/** 多主体提及保留稳定 Agent ID；节点增删只改变收件集合，不改变草稿身份。 */
import type { JSONContent } from "@tiptap/core";
import { DraftAgentRecipient } from "./draftAgentRecipient";

/** 复用现有头像、胶囊和移除交互；不从外部 HTML 接受路由身份。 */
export const AgentMention = DraftAgentRecipient.extend({ name: "agentMention" });

/** 只从真实结构化节点读取并去重；字面量 @名称没有收件语义。 */
export function read_agent_mention_ids(document: JSONContent): string[] {
  const ids = new Set<string>();
  const visit = (node: JSONContent) => {
    if (node.type === "agentMention" && typeof node.attrs?.agent_id === "string" && node.attrs.agent_id.trim()) ids.add(node.attrs.agent_id);
    node.content?.forEach(visit);
  };
  visit(document);
  return [...ids];
}

/** 文本场景拒绝全部附件、其他会话引用和未知节点；不会过滤掉后继续发送。 */
export function assert_text_composer(document: JSONContent): void {
  const allowed = new Set(["doc", "paragraph", "text", "hardBreak", "codeBlock", "bulletList", "orderedList", "listItem", "agentMention"]);
  const visit = (node: JSONContent) => {
    if (!node.type || !allowed.has(node.type)) throw new Error("This input accepts text and Agent mentions only.");
    if (node.marks?.some(mark => !["bold", "italic", "strike", "code", "link", "underline"].includes(mark.type))) throw new Error("Unsupported text formatting.");
    if (node.type === "agentMention" && (typeof node.attrs?.agent_id !== "string" || !node.attrs.agent_id.trim())) throw new Error("Invalid Agent mention.");
    node.content?.forEach(visit);
  };
  visit(document);
}
