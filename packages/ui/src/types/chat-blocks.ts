/** canonical 消息内容的通用展示块；领域投影可注入 Power 与附件，SDK 拥有正文顺序与交互反馈。 */
import type { ChatRecoveryProps } from "./chat-recovery";
import type { ChatInputMember } from "./chat-input";
import type { ReactNode } from "react";
import type { SessionAgentInteraction, SessionAgentActionPart, SessionAgentDataPart, SessionAgentErrorPart, SessionAgentFilePart, SessionAgentInputPart, SessionAgentViewPart, SessionAgentReasoningPart, SessionAgentTextPart, SessionAgentToolPart, SessionTurnFileDiffData, SessionUserMessagePart } from "@downcity/type";
import type { DowncityChatPanelProps } from "./chat";
/** 共享同一时间线的活动记录。 */
export type AgentActivityPart = SessionAgentToolPart | SessionAgentActionPart | SessionAgentReasoningPart | SessionAgentInputPart;
/** 正文协议中已解析的附件信息；本地路径由宿主按权限解释。 */
export interface AgentMessageAttachment {
  /** 附件路径或资源位置。 */ path: string;
  /** 媒体类型。 */ type: "document" | "photo" | "video" | "audio" | "voice";
  /** 可选说明。 */ caption?: string;
}
/** 按 canonical 顺序呈现的单层内容块。 */
export type AgentMessageBlock =
  | { /** Power 内容。 */ type: "view"; /** canonical 内容或受信任宿主预览。 */ part: SessionAgentViewPart; /** 是否只为生成中的预览。 */ preview?: boolean }
  | { /** 工具内的独立用户交互，不展示工具活动。 */ type: "interaction"; /** 保留 canonical 顺序与来源的原工具 Part。 */ part: SessionAgentToolPart; /** 原请求及其真实响应状态。 */ interaction: SessionAgentInteraction }
  | { /** 正文。 */ type: "text"; /** canonical 正文。 */ part: SessionAgentTextPart }
  | {
      /** 拥有独立阅读入口的 Markdown 文章。 */ type: "article";
      /** 文章所属的原始文字 Part，用于保持气泡顺序与来源身份。 */ part: SessionAgentTextPart;
      /** 开始标签在原始文字中的字符位置，区分同一 Part 内的多篇文章。 */ offset: number;
      /** 首行一级标题的纯文本，用于聊天链接与阅读标签。 */ title: string;
      /** 包含标题和完整正文的 Markdown，不含文章标签。 */ markdown: string;
    }
  | { /** 连续活动。 */ type: "activity"; /** 原位有序的工具、操作、输入与推理。 */ parts: AgentActivityPart[] }
  | { /** 文件。 */ type: "file"; /** canonical 文件。 */ part: SessionAgentFilePart }
  | { /** 正文附件。 */ type: "attachment"; /** 来源正文。 */ part: SessionAgentTextPart; /** 标签在原文的字符位置。 */ offset: number; /** 完整标签。 */ source: string; /** 经过协议解析的附件。 */ file: AgentMessageAttachment }
  | { /** 文件差异。 */ type: "file-diff"; /** 来源数据。 */ part: SessionAgentDataPart; /** 已验证的差异。 */ data: SessionTurnFileDiffData }
  | { /** 错误。 */ type: "error"; /** canonical 错误。 */ part: SessionAgentErrorPart };
/** Agent 正文展示能力。 */
export interface AgentMessageContentProps extends ChatRecoveryProps {
  /** 消息稳定标识。 */ message_id: string;
  /** canonical 顺序的展示块。 */ blocks: readonly AgentMessageBlock[];
  /** 当前消息是否正在生成。 */ streaming: boolean;
  /** 正文自适应平滑，默认开启；停止或失败时可关闭并立即显示完整内容，历史及导出不播放。 */ smooth?: boolean;
  /** 正文后的操作栏。 */ actions?: ReactNode;
  /** 打开文章阅读视图；未提供时直接展示完整 Markdown，适用于静态导出。 */
  on_open_article?(article: Extract<AgentMessageBlock, { type: "article" }>): void;
  /** 替换业务块展示；undefined 使用 SDK 默认行为，null 显式隐藏。 */ render_block?(block: Exclude<AgentMessageBlock, { type: "text" | "error" }>): ReactNode;
  /** 是否显示当前消息的 canonical 错误。 */ show_errors?: boolean;
  /** 重试当前错误的宿主提交能力。 */ retry_message?(message_id: string): Promise<void>;
  /** 运行态和队列是否允许重试。 */ can_retry?: boolean;
  /** 文件缺少名称时的文案。 */ file_label?: string;
  /** 默认活动展示使用的交互响应能力。 */ on_respond_interaction?: DowncityChatPanelProps["on_respond_interaction"];
  /** 非标准交互的业务呈现。 */ render_interaction?: DowncityChatPanelProps["render_interaction"];
}
/** 用户正文展示能力；不持有 Session 重写事务。 */
export interface UserMessageContentProps {
  /** canonical 消息标识。 */ message_id: string;
  /** 原位有序的正文、引用与附件。 */ parts: readonly SessionUserMessagePart[];
  /** 宿主文件预览；省略时显示文件链接。 */ render_file?(part: Extract<SessionUserMessagePart, { type: "file" }>): ReactNode;
  /** 宿主引用预览；省略时显示可展开快照。 */ render_reference?(part: Extract<SessionUserMessagePart, { type: "context" }>): ReactNode;
  /** 提及胶囊中的宿主头像；名称与稳定身份仍由 SDK 按原位置展示。 */ render_agent_avatar?(agent: ChatInputMember, class_name: string): ReactNode;
}
