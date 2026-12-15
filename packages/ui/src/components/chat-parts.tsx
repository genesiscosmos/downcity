/** 默认消息部件：顺序、活动与交互展示由消息组件和 ChatPanel 共同消费。 */
import { type ReactNode } from "react";
import { read_session_turn_file_diff_data } from "@downcity/type";
import { FileDiff } from "./file-diff";
import { AgentFile } from "./agent-attachment";
import { ChatReferenceBlock } from "./chat-input/ChatResources";
import { is_chat_reference_tag } from "./chat-input/session-reference";
import { use_control_translation } from "../lib/control-messages";
import { AgentActivity } from "./agent-activity";
import { chat_activity_part } from "../lib/chat-activity";
import type { AgentActivityPart } from "../types/chat-blocks";
import { MarkdownView } from "./markdown/MarkdownView";
import type { DowncityChatChangedFile, DowncityChatContentPart, DowncityChatMessagePart, DowncityChatPanelProps, DowncityChatQuestion } from "../types/chat";
function format_value(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

/** 聊天摘要不要求 Session 的文件状态信息，也不伪造状态。 */
function ChangedFiles({ files = [] }: { /** 受控面板接收的文件摘要。 */ files?: DowncityChatChangedFile[] }) {
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return <FileDiff data={{ additions, deletions, files: files.map(({ path, additions, deletions, diff }) => ({
    file: path, additions, deletions, patch: diff ?? "",
  })) }} />;
}

function render_part(part: DowncityChatMessagePart, on_respond_interaction?: DowncityChatPanelProps["on_respond_interaction"], render_interaction?: DowncityChatPanelProps["render_interaction"], streaming = false): ReactNode {
  if (part.type === "input") return <AgentActivity parts={[chat_activity_part(part, 0)!]} />;
  if (part.type === "text") return <MarkdownView text={part.text ?? ""} mode={streaming && part.state === "streaming" ? "streaming" : "static"} layout="embedded" />;
  if (part.type === "reasoning" || part.type === "tool") return <AgentActivity parts={[chat_activity_part(part, 0)!]} />;
  if (part.type === "interaction") return <InteractionHistory part={part} />;
  if (part.type === "changed-files") return <ChangedFiles files={part.files} />;
  if (part.type === "operation") return <AgentActivity parts={[chat_activity_part(part, 0)!]} />;
  if (part.type === "file") return <AgentFile url={part.url} filename={part.filename} media_type={part.media_type} />;
  if (part.type === "data") {
    const diff = read_session_turn_file_diff_data(part);
    if (diff) return <FileDiff part_id={part.id} data={diff} />;
    if (part.data_type && is_chat_reference_tag(part.data_type)) return <ChatReferenceBlock reference={{ tag: part.data_type, text: format_value(part.data) }} />;
  }
  if (part.type === "source") return <a className="dc-chat-source" href={part.source_url} target="_blank" rel="noreferrer">{part.source_title ?? part.source_url}</a>;
  return null;
}

/** 交互只显示历史状态；唯一可操作表单位于输入框上方的 StatusPanel。 */
function InteractionHistory({ part }: { /** 只读的交互状态投影。 */ part: DowncityChatContentPart }) {
  const translate = use_control_translation("chat");
  return <p className="dc-chat-muted-text text-xs">{part.title} · {translate(`interaction.${part.interaction_status ?? "pending"}`)}</p>;
}

/** 连续活动交给完整 Activity；交互附属记录不打断工具分组，也不复制操作表单。 */
export function render_message_parts(parts: DowncityChatMessagePart[], on_respond_interaction?: DowncityChatPanelProps["on_respond_interaction"], render_interaction?: DowncityChatPanelProps["render_interaction"], streaming = false, render_error?: (part: import("@downcity/type").SessionAgentErrorPart) => ReactNode, override_part?: (part: DowncityChatMessagePart) => ReactNode): ReactNode[] {
  const nodes: ReactNode[] = [];
  let activity: AgentActivityPart[] = [];
  const flush_activity = () => {
    if (!activity.length) return;
    nodes.push(<AgentActivity parts={activity} key={`activity-${activity[0].part_id}`} />);
    activity = [];
  };
  for (const [index, part] of parts.entries()) {
    const replacement = override_part?.(part);
    // 隐藏的 Part 不打断连续活动；替换节点与默认正文共用稳定的 Part 标识。
    if (replacement === null) continue;
    if (replacement !== undefined) {
      flush_activity();
      nodes.push(<div className="dc-chat-part" key={part.id}>{replacement}</div>);
      continue;
    }
    if (part.type === "error" && part.error_part) { flush_activity(); nodes.push(<div key={part.id}>{render_error?.(part.error_part) ?? <p role="alert">{part.error_part.message}</p>}</div>); continue; }
    if (part.type === "step-start") continue;
    if (part.type === "interaction" && part.interaction_tool_call_id && parts.some(item => item.type === "tool" && item.tool_call_id === part.interaction_tool_call_id)) continue;
    const canonical = chat_activity_part(part, index);
    if (canonical) activity.push(canonical);
    else { flush_activity(); nodes.push(<div className="dc-chat-part" key={part.id}>{render_part(part, on_respond_interaction, render_interaction, streaming)}</div>); }
  }
  flush_activity();
  return nodes;
}
