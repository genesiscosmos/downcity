/** Messenger 的有序消息内容与外部目标；不承载 Agent 或 Conversation 归属。 */

/** 原样交给平台排版的一段文本。 */
export interface MessengerTextBlock {
  /** 内容块判别字段。 */
  type: "text";
  /** 要发送的文本正文。 */
  text: string;
}

/** 由调用方 Workspace 读取或由平台下载上传的一份附件。 */
export interface MessengerAttachmentBlock {
  /** 附件语义；平台负责映射到其支持的消息类型。 */
  type: "file" | "image" | "voice" | "audio" | "video";
  /** 调用时为文件路径或 HTTP(S) URL；入队后本地文件为私有快照路径。 */
  source: string;
  /** 可选附件说明；由平台决定随附件发送或作为紧接的文本发送。 */
  caption?: string;
}

/** 数组顺序就是平台投递顺序，文本永远不会解释为附件指令。 */
export type MessengerContentBlock = MessengerTextBlock | MessengerAttachmentBlock;

/** 一次主动发送的完整外部地址，无需预先创建 Conversation。 */
export interface MessengerOutboundTarget {
  /** City 中负责发送的 Bot Account ID。 */
  account_id: string;
  /** 平台原始聊天 ID。 */
  chat_id: string;
  /** 可选的平台 Thread/Topic ID。 */
  thread_id?: string;
}

/** 发起方声明的有序消息。 */
export interface MessengerSendInput extends MessengerOutboundTarget {
  /** 单段文本交付的业务身份；同一主体、项目与目标下重复提交只返回首条发件记录。 */
  once_key?: string;
  /** 有序正文和附件内容；至少包含一个内容块。 */
  content: MessengerContentBlock[];
  /** 最早允许开始投递的 Unix 毫秒时间。 */
  available_at?: number;
}

/** 平台消息上的表情操作。 */
export interface MessengerReactInput extends MessengerOutboundTarget {
  /** 目标平台消息 ID。 */
  message_id: string;
  /** 平台支持的 Unicode Emoji。 */
  emoji: string;
  /** 是否请求平台的大号表情展示。 */
  is_big?: boolean;
}

/** 平台连接器发送有序消息所需的最小参数。 */
export interface MessengerChannelContentParams {
  /** 平台原始聊天 ID。 */
  chatId: string;
  /** 可选平台聊天类型，仅影响平台回复排版。 */
  chatType?: string;
  /** Telegram Topic ID。 */
  messageThreadId?: number;
  /** 平台字符串 Thread ID，供支持非数字话题的平台使用。 */
  thread_id?: string;
  /** 自动回复所引用的平台消息 ID。 */
  message_id?: string;
  /** 是否引用 message_id 所指消息。 */
  reply_to_message?: boolean;
  /** 按数组顺序发送的内容。 */
  content: MessengerContentBlock[];
  /** 本地快照允许读取的根目录，连接器不得自行推断调用方 Workspace。 */
  attachment_roots: string[];
}
