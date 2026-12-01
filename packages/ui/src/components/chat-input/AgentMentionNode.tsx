/** 正文 Agent 提及节点：保留稳定身份，并复用输入区的头像、引用胶囊与移除交互。 */
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { TbX } from "./input-icons";
import { InputAvatar as AgentAvatar } from "./host";
import { use_chat_input_host } from "./host";


/** 与引用共用胶囊排版、基线和移除按钮；提及名称仅展示，不触发预览。 */
function AgentMentionView({ node, deleteNode, editor }: NodeViewProps) {
  const translate = use_chat_input_host().translate;
  const name = String(node.attrs.name || node.attrs.agent_id || "");
  const remove_label = translate("composer.remove_agent_mention");
  return <NodeViewWrapper as="span" className="inline align-baseline">
    <span contentEditable={false} className="chat-reference-block" title={`@${name}`}>
      <span className="chat-reference-label">
        <AgentAvatar agent={{ agent_id: String(node.attrs.agent_id || ""), name, avatar_url: String(node.attrs.avatar_url || "") }} class_name="size-[1em] self-center" />
        <span className="chat-reference-title">{name}</span>
      </span>
      {editor.isEditable ? <button type="button" className="chat-reference-action" onClick={deleteNode} aria-label={remove_label} title={remove_label}><TbX aria-hidden="true" /></button> : null}
    </span>
  </NodeViewWrapper>;
}

/** 原子提及可以整体删除；不接受外部 HTML 注入 Agent 身份。 */
export const AgentMentionNode = Node.create({
  name: "agentMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ agent_id: { default: "", rendered: false }, name: { default: "", rendered: false }, avatar_url: { default: "", rendered: false } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ["span", { class: "chat-reference-block", "data-agent-mention": "" }, `@${node.attrs.name}`],
  renderText: ({ node }) => `@${node.attrs.name}`,
  addNodeView: () => ReactNodeViewRenderer(AgentMentionView),
});
