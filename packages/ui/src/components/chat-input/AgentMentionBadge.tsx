/** 输入区与用户消息共享的 Agent 提及胶囊；身份、头像和操作由调用方提供。 */
import type { ReactNode } from "react";
import type { ChatInputMember } from "../../types/chat-input";
import { InputAvatar } from "./host";

/** 名称保持快照语义，消息阅读态省略编辑操作。 */
export function AgentMentionBadge({ agent, render_avatar, children }: {
  /** 提及时保存的稳定身份、展示名称和可选头像。 */ agent: ChatInputMember;
  /** 宿主头像展示；未提供时沿用输入区默认头像。 */ render_avatar?: (agent: ChatInputMember, class_name: string) => ReactNode;
  /** 编辑器提供的移除操作；消息正文不传入。 */ children?: ReactNode;
}) {
  const avatar_class_name = "size-[1em] self-center";
  return <span contentEditable={false} className="chat-reference-block" data-agent-mention={agent.agent_id} title={`@${agent.name}`}>
    <span className="chat-reference-label">
      {render_avatar?.(agent, avatar_class_name) ?? <InputAvatar agent={agent} class_name={avatar_class_name} />}
      <span className="chat-reference-title">{agent.name}</span>
    </span>
    {children}
  </span>;
}
