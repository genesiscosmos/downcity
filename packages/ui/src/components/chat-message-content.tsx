/** 消息内容的共享展示：canonical 顺序、流式 Markdown、错误重试与用户引用均由 SDK 持有。 */
import { Fragment, type ReactNode } from "react";
import { TbArrowUpRight, TbFileText } from "react-icons/tb";
import { AgentAttachment, AgentFile } from "./agent-attachment";
import { FileDiff } from "./file-diff";
import { is_messenger_runtime_context_tag, read_presentation_action } from "@downcity/type";
import { AudioPlayer, is_audio_file } from "./audio-player";
import { MarkdownView } from "./markdown/MarkdownView";
import { AgentText } from "./markdown/AgentText";
import { AgentInteraction } from "./status-panel/AgentInteraction";
import { SessionErrorRecovery } from "./session-error-recovery";
import { render_message_parts } from "./chat-parts";
import { is_chat_reference_tag } from "./chat-input/session-reference";
import { session_message_to_chat_message } from "../lib/session-message";
import { compose_inline_markdown } from "../lib/inline-markdown";
import { read_user_message_mention } from "../lib/user-message-mentions";
import { AgentMentionBadge } from "./chat-input/AgentMentionBadge";
import { MarkdownInlineContext } from "./markdown/markdown_inline_content";
import { ChatAttachmentBlock, ChatReferenceBlock } from "./chat-input/ChatResources";
import { agent_message_actions_group_class_name, agent_message_content_class_name } from "../lib/message-layout";
import type { AgentMessageBlock, AgentMessageContentProps, UserMessageContentProps } from "../types/chat-blocks";

/** 完整 Agent 正文：宿主可替换业务块，SDK 始终拥有文本、错误与重试生命周期。 */
export function AgentMessageContent({ message_id, blocks, streaming, smooth = true, actions, on_open_article, render_block, show_errors = true, retry_message, can_retry = false, file_label = "File", on_respond_interaction, render_interaction, ...recovery }: AgentMessageContentProps) {
  const smooth_text = smooth && !blocks.some(block => block.type === "error");
  const render = (block: AgentMessageBlock) => {
    if (block.type === "text") return <div data-chat-selectable-message data-chat-message-id={message_id} data-chat-message-role="agent" className="min-h-[1lh]"><AgentText text={block.part.text} streaming={streaming && block.part.state === "streaming"} smooth={smooth_text} /></div>;
    if (block.type === "article") {
      if (!on_open_article) return <MarkdownView text={block.markdown} mode="static" layout="embedded" />;
      return <button type="button" className="agent-article-link" onClick={() => on_open_article(block)}>
        <TbFileText aria-hidden /><span>{block.title}</span><TbArrowUpRight aria-hidden />
      </button>;
    }
    if (block.type === "error") {
      if (!show_errors) return null;
      return <SessionErrorRecovery key={block.part.part_id} {...recovery} message_id={message_id} part={block.part} retry_message={retry_message} can_retry={can_retry} />;
    }
    const custom = render_block?.(block);
    if (custom !== undefined) return custom;
    if (block.type === "file") return <AgentFile {...block.part} filename={block.part.filename || file_label} />;
    if (block.type === "interaction") return <AgentInteraction part={block.interaction} read_only={!on_respond_interaction} retain_result respond={async (input, private_question) => { if (private_question) throw new Error("Private questions require a dedicated host renderer"); await on_respond_interaction?.(input.interaction_id, input.response); }} />;
    if (block.type === "file-diff") return <FileDiff part_id={block.part.part_id} data={block.data} />;
    if (block.type === "attachment") return <AgentAttachment file={block.file} source={block.source} />;
    const parts = block.type === "activity" ? block.parts : [block.part];
    const projected = session_message_to_chat_message({ message_id, role: "agent", parts });
    return render_message_parts(projected.parts ?? [], on_respond_interaction, render_interaction, streaming);
  };
  if (!blocks.length) return null;
  return <div className={agent_message_actions_group_class_name}><div data-chat-content-region={message_id} className={agent_message_content_class_name}>{blocks.map(block => <Fragment key={block_key(block)}>{render(block)}</Fragment>)}</div>{actions}</div>;
}

/** Power 预览发布后沿用工具来源键，流式阶段不重新挂载业务界面。 */
function block_key(block: AgentMessageBlock): string {
  if (block.type === "view" && block.part.source_tool_call_id) return `power-source:${block.part.source_tool_call_id}`;
  if (block.type === "attachment" || block.type === "article") return `${block.part.part_id}:${block.type}:${block.offset}`;
  if (block.type === "interaction") return `interaction:${block.interaction.interaction_id}`;
  return block.type === "activity" ? block.parts[0]?.part_id ?? "activity" : block.part.part_id;
}

/** 用户正文的默认内容已完整可用，宿主只替换受权限约束的文件与引用预览。 */
export function UserMessageContent({ message_id, parts, render_file, render_reference, render_agent_avatar }: UserMessageContentProps) {
  const mentions = parts.map((_, index) => read_user_message_mention(parts, index));
  const content = compose_inline_markdown<ReactNode>(parts.flatMap((part, index): (string | { /** 当前 canonical part 的展示节点。 */ atom: ReactNode })[] => {
    if (part.type === "text") {
      const mention = mentions[index + 1];
      return [mention ? part.text.slice(0, -mention.text.length) : part.text];
    }
    const action = read_presentation_action(part);
    if (action) return [{ atom: <span key={part.part_id}>{action.label}</span> }];
    const mention = mentions[index];
    if (mention) return [{ atom: <AgentMentionBadge key={part.part_id} agent={mention.agent} render_avatar={render_agent_avatar} /> }];
    if (part.type === "context" && is_messenger_runtime_context_tag(part.tag)) return [];
    if (part.type === "context" && is_chat_reference_tag(part.tag)) return [{ atom: <Fragment key={part.part_id}>{render_reference?.(part) ?? <ChatReferenceBlock reference={{ text: part.context, tag: part.tag }} />}</Fragment> }];
    if (part.type === "file") return [{ atom: <Fragment key={part.part_id}>{render_file?.(part) ?? (is_audio_file(part) ? <AudioPlayer variant="waveform" src={part.url} title={part.filename} /> : <ChatAttachmentBlock attachment={{ attachment_id: part.part_id, url: part.url, filename: part.filename || "File", media_type: part.media_type }} />)}</Fragment> }];
    return [];
  }));
  return <div className="user-message-content downcity-writing-text chat-text-size-content" data-chat-selectable-message data-chat-message-id={message_id} data-chat-message-role="user"><MarkdownInlineContext.Provider value={content}><MarkdownView layout="embedded" text={content.text} mode="static" /></MarkdownInlineContext.Provider></div>;
}
