/** 状态面板的数据与动作契约；宿主持有队列调度、来源地址和提交 transport。 */
import type { ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import type { RespondSessionInteractionInput, SessionAgentInteraction } from "@downcity/type";
import type { ChatInputHost, PromptInputSurfaceSlots } from "./chat-input";
import type { ChatControlMessages } from "./chat-controls";

/** 一条待发送消息，不包含调度策略。 */
export interface QueuedChatMessage {
  /** 当前会话内稳定的队列项标识。 */ message_id: string;
  /** 按原子节点顺序保存的编辑文档。 */ input: JSONContent;
  /** 是否正在提交，提交中的项目不能移动或编辑。 */ sending: boolean;
}
/** 队列展示与宿主动作。 */
export interface MessageQueueProps extends ChatControlMessages {
  /** 分类页签已表达名称时隐藏重复标题，整队操作继续显示。 */ hide_header_title?: boolean;
  /** 宿主导航栏已承载整队操作时隐藏列表中的操作；默认保留独立队列的暂停入口。 */ hide_header_actions?: boolean;
  /** 按发送顺序排列的队列。 */ queued_messages: readonly QueuedChatMessage[];
  /** 是否暂停自动发送。 */ queue_paused: boolean;
  /** 正在输入区编辑的条目标识；存在时锁定队列操作。 */ editing_message_id?: string;
  /** 删除指定队列项。 */ remove_queued_message(message_id: string): void;
  /** 立即发送指定队列项，宿主负责错误处理。 */ send_queued_message(message_id: string): Promise<void>;
  /** 在宿主输入区编辑完整文档。 */ edit_queued_message(message_id: string): void;
  /** 设置整队暂停状态。 */ set_queue_paused(paused: boolean): void;
  /** 将条目放到尚未发送部分的首位。 */ pin_queued_message(message_id: string): void;
  /** 在默认发送和更多菜单前追加逐条操作；发送或编辑期间与默认操作一同锁定。 */ render_item_actions?: (message: QueuedChatMessage) => ReactNode;
  /** 定制附件与引用展示；省略时提供可展开的默认资源摘要。 */ render_resources?(input: JSONContent): ReactNode;
}
/** 待处理交互及其完整来源身份。 */
export interface PendingInteractionItem {
  /** 共享 Session 协议中的交互快照。 */ part: SessionAgentInteraction;
  /** 跨来源稳定唯一的展示 key；省略时使用 interaction_id。 */ key?: string;
  /** 面向用户的来源名称；同时作为审批身份标签导航的完整提示。 */ label?: string;
  /** 宿主提供的真实 Agent 头像和姓名标签；审批将它合并到标题旁，其他交互保留来源行。 */ approval_identity?: ReactNode;
  /** 打开来源详情，由宿主处理导航及错误。 */ open_details?(): void;
}
/** 独立待处理区的输入。 */
export interface PendingInteractionAreaProps extends ChatControlMessages {
  /** 分类页签已表达名称时隐藏重复标题，来源和翻页操作继续显示。 */ hide_header_title?: boolean;
  /** 当前范围内的交互，终态自动过滤。 */ items: readonly PendingInteractionItem[];
  /** 完整来源随提交传回，私密问题标记交给宿主选择安全 transport。 */ respond(input: RespondSessionInteractionInput, private_question: boolean, item: PendingInteractionItem): Promise<void>;
}
/** 子会话面向用户的状态。 */
export type SubSessionStatus = "idle" | "working" | "action_required" | "failed" | "completed";
/** 与地址结构无关的子会话展示数据。 */
export interface SubSessionItem<Address = unknown> {
  /** 跨 Agent 与 Session 唯一的行标识。 */ key: string;
  /** 宿主自己的完整导航地址，SDK 原样传回。 */ address: Address;
  /** 标题；空值使用本地化默认标题。 */ title: string;
  /** 相对根会话的层级，直接子会话为一。 */ depth: number;
  /** 当前可见状态。 */ status: SubSessionStatus;
}
/** 子会话列表及宿主导航。 */
export interface SubSessionListProps<Address = unknown> extends ChatControlMessages {
  /** 分类页签已表达名称时隐藏独立标题行。 */ hide_header_title?: boolean;
  /** 父节点优先排列的已加载后代。 */ items: readonly SubSessionItem<Address>[];
  /** 打开选中地址；失败会在列表中显示。 */ on_select(address: Address): Promise<void>;
  /** 宿主按条目的完整身份渲染执行者头像；显示在标题左侧，状态图标位于行右侧，建议使用 16px 尺寸并提供执行者名称。 */ render_avatar?(item: SubSessionItem<Address>): ReactNode;
}
/** 分类共用的紧凑标题行。 */
export interface StatusPanelHeaderProps {
  /** 已在页签表达分类时隐藏标题；没有来源或操作时整个标题行不占空间。 */ hide_title?: boolean;
  /** 本地化分类标题。 */ title: string;
  /** 可选来源与详情入口。 */ source?: ReactNode;
  /** 分类整体动作。 */ actions?: ReactNode;
}
/** 一个活动 Shell 的只读展示条目。 */
export interface StatusPanelShellItem {
  /** Workspace 与 Shell 组成的稳定唯一身份。 */
  key: string;
  /** 宿主提供的脱敏命令，截断时仍可悬停查看全文。 */
  cmd: string;
  /** 仅展示启动中和运行中，终态由宿主从集合移除。 */
  status: "starting" | "running";
  /** 原始所属 Session 的可辨识名称，由宿主解析真实归属。 */
  session_label: string;
}
/** 活动 Shell 列表与本地化文案。 */
export interface ShellListProps extends ChatControlMessages {
  /** 分类页签已表达名称时隐藏独立标题行。 */ hide_header_title?: boolean;
  /** 当前 Session 及所有后代拥有的活动 Shell，顺序由宿主确定。 */
  items: readonly StatusPanelShellItem[];
  /** 打开指定稳定身份的只读输出；提供时每行成为可访问按钮，宿主负责查看页面和进程归属校验。 */
  on_select?(key: string): void;
}
/** 宿主提供的输入区分类页；SDK 只维护导航和页面生命周期，不读取页面业务数据。 */
export interface StatusComposerPage {
  /** 当前面板内稳定且非空的唯一标识；input、queue、interaction、sub_sessions、shells 为保留值，冲突项忽略，重复标识保留首项。 */ id: string;
  /** 分类按钮的本地化名称，供读屏和悬停、键盘聚焦提示使用。 */ label: string;
  /** 工具栏内唯一可见的图标，随添加按钮使用统一尺寸；不嵌套交互控件。 */ icon: ReactNode;
  /** 可选的动态说明，例如上下文用量；显示在分类名称之后。 */ hint?: string;
  /** 持续挂载的正文；仅激活时参与布局、键盘和读屏访问，自然高度为 80–240px，超出后滚动。 */ content: ReactNode;
}
/** 一个会话的完整状态面板。 */
export interface StatusPanelProps<Address = unknown> extends ChatControlMessages {
  /** 持续挂载的编辑器与底部工具栏区域；添加/返回原位替换，分类常驻，返回与 Escape 恢复所属编辑器选区。队列激活时在分类右侧显示暂停。省略时显示独立浮层导航。 */ composer?: PromptInputSurfaceSlots;
  /** 按数组顺序排列于内置分类之前、固定添加/返回按钮之后的宿主页面；仅与 composer 组合时生效，移除当前页会回到输入并恢复编辑器焦点。 */ composer_pages?: readonly StatusComposerPage[];
  /** 当前会话的本地队列。 */ queue?: MessageQueueProps;
  /** 已解析来源的交互与响应动作。 */ interactions?: PendingInteractionAreaProps;
  /** 每个新待处理交互出现时自动切到交互分类；按 key 或 interaction_id 去重，同一交互刷新保留手动选择，默认关闭。 */ auto_expand_interactions?: boolean;
  /** 已加载子会话与导航动作。 */ sub_sessions?: SubSessionListProps<Address>;
  /** 当前会话及所有后代的活动 Shell。 */ shells?: ShellListProps;
  /** 来源解析或详情操作错误。 */ error?: string;
  /** 完整会话身份；变化时释放所有临时状态，包括尚未提交的私密值。 */ session_key: string;
}

/** 队列文档内附件与引用的独立展示。 */
export interface QueuedMessageResourcesProps {
  /** 队列保存的完整编辑文档。 */ input: JSONContent;
  /** 可选资源预览与本地化能力；组合输入内默认继承输入实例。 */ host?: ChatInputHost;
}

/** 分类标识；空串表示输入页面，独立展示时表示浮层关闭。 */
export type StatusTab = "queue" | "interaction" | "sub_sessions" | "shells" | "";
/** 分类图标、名称与数量。 */
export interface StatusPillLabelProps {
  /** 仅作视觉提示的图标。 */ icon: ReactNode;
  /** 不含数量的本地化名称。 */ label: string;
  /** 当前条目数。 */ count: number;
}
/** 可独用的子会话状态图标。 */
export interface SubSessionStatusIconProps extends ChatControlMessages {
  /** 当前会话对用户可见的状态。 */ status: SubSessionStatus;
}
