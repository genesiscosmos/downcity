/**
 * Chat UI 的公共展示协议。
 *
 * 该协议刻意贴近 Session SDK 的 canonical message，不包含网络、存储或
 * Electron 能力；宿主负责把自己的 SessionMessage 投影到这里。
 */
import type { ChatRecoveryProps } from "./chat-recovery";
import type * as React from "react";
import type { DowncityChatInputPart } from "./chat-runtime-input";

/** Chat 面板运行状态。 */
export type DowncityChatStatus = "ready" | "submitted" | "streaming" | "building-context" | "error";
/** 消息角色。 */
export type DowncityChatMessageRole = "user" | "assistant" | "system" | "error";
/** 消息 part 类型。 */
export type DowncityChatMessagePartType = "text" | "reasoning" | "tool" | "interaction" | "file" | "source" | "operation" | "changed-files" | "data" | "step-start" | "input" | "error";

/** Chat 消息中的结构化 Part；运行时输入使用独立的 input 协议。 */
export type DowncityChatMessagePart = DowncityChatContentPart | DowncityChatInputPart;

/** Chat 消息中的正文、活动与交互 Part。 */
export interface DowncityChatContentPart {
  /** part 稳定标识。 */ id: string;
  /** part 类型；input 使用独立的判别分支。 */ type: Exclude<DowncityChatMessagePartType, "input">;
  /** canonical 活动快照；SDK 保留字段供完整 Activity 使用，不重新猜测工具语义。 */ activity_part?: import("./chat-blocks").AgentActivityPart;
  /** canonical 交互请求与已保存历史结果；待处理表单由 StatusPanel 持有。 */ interaction?: import("@downcity/type").SessionAgentInteraction;
  /** canonical 错误及同帧恢复描述，不包含执行权限。 */ error_part?: import("@downcity/type").SessionAgentErrorPart;
  /** 文本内容。 */ text?: string;
  /** part 是否仍在流式生成。 */ state?: string;
  /** 工具调用标识。 */ tool_call_id?: string;
  /** 工具注册名称。 */ tool_name?: string;
  /** 工具显示名称。 */ tool_display_name?: string;
  /** 工具状态。 */ tool_state?: string;
  /** 工具输入。 */ input?: unknown;
  /** 工具尚未完成输入时的原始 JSON 文本。 */ input_text?: string;
  /** 工具输出。 */ output?: unknown;
  /** 工具错误。 */ error?: string;
  /** 交互标识。 */ interaction_id?: string;
  /** 交互关联的工具调用标识。 */ interaction_tool_call_id?: string;
  /** 交互标题。 */ title?: React.ReactNode;
  /** 交互说明。 */ description?: React.ReactNode;
  /** 交互类型。 */ interaction_type?: "approval" | "question" | string;
  /** 交互业务请求 payload。 */ interaction_payload?: unknown;
  /** 交互响应 schema。 */ interaction_response_schema?: unknown;
  /** 交互状态。 */ interaction_status?: string;
  /** 问题集合。 */ questions?: DowncityChatQuestion[];
  /** 文件 URL。 */ url?: string;
  /** 文件 MIME 类型。 */ media_type?: string;
  /** 文件名。 */ filename?: string;
  /** source 标题。 */ source_title?: string;
  /** source 地址。 */ source_url?: string;
  /** operation 状态载荷。 */ operation?: DowncityChatOperation;
  /** changed-files 文件集合。 */ files?: DowncityChatChangedFile[];
  /** changed-files 汇总。 */ summary?: DowncityChatChangedFileSummary;
  /** data 类型。 */ data_type?: string;
  /** data 内容。 */ data?: unknown;
}

/** Question 选项。 */
export interface DowncityChatQuestionOption { /** 选项值。 */ value: string; /** 选项显示文案。 */ label: string; }
/** 一个交互问题。 */
export interface DowncityChatQuestion {
  /** 问题标识。 */ id: string;
  /** 提示文案。 */ prompt: string;
  /** 响应类型。 */ response_type: "text" | "single_select" | "multi_select" | "secret";
  /** 可选项。 */ options?: DowncityChatQuestionOption[];
}
/** 工具操作展示载荷。 */
export interface DowncityChatOperation { /** 操作状态。 */ status: string; /** 操作名称。 */ name: string; /** 操作标题。 */ label?: string; /** 操作进度。 */ progress?: number; /** 失败原因。 */ error?: string; }
/** 变更文件统计。 */
export interface DowncityChatChangedFile { /** 文件路径。 */ path: string; /** 新增行数。 */ additions: number; /** 删除行数。 */ deletions: number; /** diff 文本。 */ diff?: string; }
/** 变更文件汇总。 */
export interface DowncityChatChangedFileSummary { /** 文件数量。 */ file_count: number; /** 新增行数。 */ additions: number; /** 删除行数。 */ deletions: number; }
/** 消息附件。 */
export interface DowncityChatAttachment { /** 附件标识。 */ id: string; /** 附件名称。 */ name: string; /** 附件类型。 */ type?: string; /** 预览地址。 */ url?: string; /** 文件大小。 */ size?: number; }
/** Chat 消息。 */
export interface DowncityChatMessage {
  /** 消息标识。 */ id: string;
  /** 消息角色。 */ role: DowncityChatMessageRole;
  /** 纯文本回退内容。 */ content?: string;
  /** 按 canonical 顺序排列的 parts。 */ parts?: DowncityChatMessagePart[];
  /** 创建时间。 */ created_at?: Date | number | string;
  /** 顶层附件。 */ attachments?: DowncityChatAttachment[];
  /** 是否流式。 */ is_streaming?: boolean;
  /** 展示元数据。 */ metadata?: { official_message_id?: string; presentation_status?: string; error?: string; sequence?: number; revision?: number; turn_id?: string; session_type?: string; };
}
/** 会话摘要。 */
export interface DowncityChatThread { /** 会话标识。 */ id: string; /** 会话标题。 */ title: string; /** 更新时间。 */ updated_at?: Date | number | string; /** 是否未读。 */ unread?: boolean; /** 是否归档。 */ archived?: boolean; }
/** 输入区模型选项。 */
export interface DowncityChatModelOption { /** 模型标识。 */ id: string; /** 模型显示名称。 */ label: string; }
/** 输入附件。 */
export interface DowncityChatSubmitAttachment extends DowncityChatAttachment { /** 附件文本内容。 */ text?: string; /** 附件 base64。 */ base64?: string; }
/** Chat 输入提交意图：常规发送、显式排队或绕过队列即时调整。 */
export type DowncityChatSubmitMode = "send" | "queue" | "steer";
/** 输入提交值。 */
export interface DowncityChatSubmitInput { /** 原始富文本编辑文档，仅用于本地队列显示和完整编辑，不发送至 Session。 */ document?: import("@tiptap/core").JSONContent; /** 从富文本按原位投影的正文、引用、附件与数据；存在时提交这些 parts。 */ parts?: import("./chat-document").ChatComposerPart[]; /** 输入正文。 */ text: string; /** 输入附件。 */ attachments: DowncityChatSubmitAttachment[]; }
/** 自定义消息渲染参数。 */
export interface DowncityChatMessageRenderProps { /** 当前消息。 */ message: DowncityChatMessage; }
/** 可独立嵌入侧栏的会话列表。选中状态、分页数据与所有写操作由宿主持有。 */
export interface ChatHistoryProps {
  /** 按宿主排序展示的历史会话。 */ threads: readonly DowncityChatThread[];
  /** 当前选中会话的稳定标识。 */ current_thread_id?: string;
  /** 显示列表标题，宿主已有标题时可关闭。 */ show_header?: boolean;
  /** 初次加载期间显示进度并阻止重复分页。 */ loading?: boolean;
  /** 存在下一页时显示加载按钮。 */ has_more?: boolean;
  /** 仅锁定分页按钮，已有会话仍可操作。 */ loading_more?: boolean;
  /** 禁用选择、行操作和分页，保留列表滚动。 */ disabled?: boolean;
  /** 翻译历史列表及无障碍标签，缺省继承上层文案。 */ translate?: DowncityChatPanelProps["translate"];
  /** 选择一条会话。 */ on_select?: DowncityChatPanelProps["on_select_thread"];
  /** 点击默认归档按钮；未提供时不显示该按钮。 */ on_archive?: DowncityChatPanelProps["on_archive_thread"];
  /** 请求宿主追加下一页会话。 */ on_load_more?: DowncityChatPanelProps["on_load_more_threads"];
  /** 替换默认归档按钮；操作与选择按钮并列，返回 null 可隐藏操作。 */ render_thread_actions?: (thread: DowncityChatThread) => React.ReactNode;
}

/** Chat Panel 属性。 */
export interface DowncityChatPanelProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "title" | "translate">, Pick<ChatRecoveryProps, "model_retry"> {
  /** 恢复已卸载对话的阅读位置（像素）；省略时打开最新消息。 */
  initial_scroll_top?: number;
  /** 读者滚动时通知宿主保存位置；回到底部时传 undefined 以便下次跟随最新消息。 */
  on_scroll_top_change?(top: number | undefined): void;
  /** 可选 Chat runtime；提供后由 runtime 持有消息、状态和提交逻辑。 */
  runtime?: import("../lib/chat-runtime").DowncityChatRuntime;
  /** Optional host translations for shared message interaction and composer labels; missing keys use SDK defaults. */ translate?: import("./chat-controls").ChatControlTranslate;
  /** Public Agent identity used by shared assistant message rows; does not grant runtime capabilities. */ agent?: import("./chat-message").MessageIdentity;
  /** 当前会话。 */ thread?: DowncityChatThread | null;
  /** 历史会话。 */ threads?: DowncityChatThread[];
  /** 消息列表。 */ messages?: DowncityChatMessage[];
  /** 运行状态。 */ status?: DowncityChatStatus;
  /** 初始历史打开状态。 */ history_open?: boolean;
  /** 历史加载状态。 */ history_loading?: boolean;
  /** 是否有更多历史。 */ has_more_threads?: boolean;
  /** 是否登录。 */ is_logged_in?: boolean;
  /** 标题。 */ title?: React.ReactNode;
  /** Render the standard header; disable when the host already owns a conversation header. */ show_header?: boolean;
  /** Load preceding canonical messages inside this panel's scroll area; the panel preserves the visible scroll position on prepend. */ on_load_earlier?: () => void | Promise<void>;
  /** Disable repeated history requests while the host loads a page. */ earlier_loading?: boolean;
  /** Accessible idle text for the preceding-history action. */ earlier_label?: string;
  /** Accessible progress text while preceding history is loading. */ earlier_loading_label?: string;
  /** Host-owned history failure shown next to its retry action. */ earlier_error?: string;
  /** 空状态标题。 */ empty_title?: React.ReactNode;
  /** 空状态描述。 */ empty_description?: React.ReactNode;
  /** 输入占位符。 */ input_placeholder?: string;
  /** 可选模型列表。 */ model_options?: DowncityChatModelOption[];
  /** 当前模型标识。 */ model_id?: string;
  /** 模型切换回调。 */ on_model_change?: (model_id: string) => void | Promise<void>;
  /** 提交消息。 */ on_submit?: (input: DowncityChatSubmitInput, mode?: DowncityChatSubmitMode) => void | Promise<void>;
  /** 停止生成。 */ on_stop?: () => void | Promise<void>;
  /** 响应当前 Session Interaction。 */ on_respond_interaction?: (interaction_id: string, response: unknown) => void | Promise<void>;
  /** 自定义 Interaction 呈现器；未提供时使用内置呈现。 */ render_interaction?: (props: { part: DowncityChatMessagePart; on_respond_interaction?: DowncityChatPanelProps["on_respond_interaction"] }) => React.ReactNode;
  /** 接管默认输入栏的添加按钮；省略时使用内置文件和图片菜单。 */ on_attach?: () => void;
  /** 新建会话。 */ on_create_thread?: () => void | Promise<void>;
  /** 选择会话。 */ on_select_thread?: (thread_id: string) => void | Promise<void>;
  /** 归档会话。 */ on_archive_thread?: (thread_id: string) => void | Promise<void>;
  /** 加载更多会话。 */ on_load_more_threads?: () => void | Promise<void>;
  /** 替换整段正文，优先于逐个 Part 渲染；操作区独立。 */ render_message?: (props: DowncityChatMessageRenderProps) => React.ReactNode;
  /** 按原顺序定制 Part；undefined 沿用默认分组，null 跳过，其余节点单独展示。 */ render_part?: (part: DowncityChatMessagePart, message: DowncityChatMessage) => React.ReactNode;
  /** 用户消息的 meta 或 Agent 消息的 actions；省略时沿用各自默认操作。 */ render_message_actions?: (props: DowncityChatMessageRenderProps) => React.ReactNode;
  /** Agent 回复布局：默认 chat 显示聊天气泡，work 使用 Work Session 的全宽文稿布局。 */ variant?: "chat" | "work";
  /** chat 模式下同时控制 Agent 名称行与头像，默认显示；work 始终隐藏两者。 */ show_agent_identity?: boolean;
  /** 自定义无可见消息时的内容，返回 null 不显示空态。 */ render_empty?: () => React.ReactNode;
  /** 完整替换 ChatComposer（含状态面板和草稿）；返回 null 可提供只读对话。 */ render_composer?: () => React.ReactNode;
  /** 当前进程仍可重试的消息标识。 */ retry_message_id?: string;
  /** 重试当前有效的失败请求。 */ on_retry_message?: (message_id: string) => Promise<void>;
  /** 顶部自定义操作。 */ render_header_actions?: () => React.ReactNode;
  /** 完整活动块的宿主能力；默认提供内建展示，Block 与导航按需适配。 */ activity_host?: import("./activity-host").ActivityHost;
  /** 与默认输入共用外壳的状态面板；宿主持有跨来源交互与子会话能力，本地队列由 runtime 适配。 */ status_panel?: Omit<import("./status-panel").StatusPanelProps, "queue" | "composer">;
  /** 底部自定义内容。 */ render_footer?: () => React.ReactNode;
}
