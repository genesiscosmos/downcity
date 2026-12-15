/** 富文本输入的可移植展示与宿主能力契约。 */
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

/** 输入栏专用按钮；显式尺寸与主操作意图不依赖通用按钮默认值。 */
export interface ChatInputButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 默认透明操作或发送/停止主操作。 */ variant?: "default" | "primary";
  /** 图标为 24px 正方形，文字按钮保持相同高度。 */ size?: "default" | "icon";
}
import type { JSONContent } from "@tiptap/core";
import type { JsonValue } from "./chat-document";
/** 提交意图由宿主 Session 决定排队策略。 */
export type ChatInputSubmitMode = "send" | "queue" | "steer";
/** 宿主确认接收后调用；编辑器在同一界面提交中清空输入并执行消息发布。 */
export type ChatInputSubmitHandoff = (commit: () => void) => void;
/** 编辑器只读取成员身份，不持有 Agent 运行实例。 */
export interface ChatInputMember {
  /** 稳定成员标识。 */ agent_id: string;
  /** 用于候选与标签的用户可见名称。 */ name: string;
  /** 仅用于候选筛选的别名、拼音等；不写入提及节点或更改显示名称。 */ search_terms?: readonly string[];
  /** 非空查询未命中 ID、名称和搜索词时，传入去掉 @ 的原始查询供宿主本地匹配；不写入提及节点。 */ matches_query?: (query: string) => boolean;
  /** 可选头像地址。 */ avatar_url?: string;
}
/** 可加入文档的文件内容。 */
export interface ChatInputFile {
  /** 原始文件名。 */ filename: string;
  /** IANA MIME 类型。 */ media_type: string;
  /** 文件内容的 Data URL。 */ data_url: string;
}
/** 宿主提供的可引用文件摘要。 */
export interface ChatInputWorkspaceFile {
  /** 工作区中的相对路径。 */ relative_path: string;
  /** 原始文件名。 */ filename: string;
  /** 最近修改时间，毫秒时间戳。 */ modified_at: number;
}
/** 附件展示快照：编辑器、队列和历史消息使用同一份资源身份。 */
export interface ChatAttachmentResource {
  /** 原子节点或消息部件的稳定标识。 */ attachment_id: string;
  /** 文件预览地址；草稿中使用 Data URL。 */ url: string;
  /** 胶囊展示和下载使用的原始文件名。 */ filename: string;
  /** 附件声明的 MIME 类型，用于区分图片和普通文件。 */ media_type: string;
}

/** 历史消息可能只有原始正文；编辑器还提供来源与选区。 */
export type ChatReferenceResource = Partial<ChatReferenceNodeAttributes> & Pick<ChatReferenceNodeAttributes, "text">;

/** 宿主可注入的节点展示与外部输入通道；SDK 管理所有编辑事务与订阅清理。 */
export interface ChatInputHost {
  /** 翻译 SDK 输入文案；key 为 composer.*、message.* 或 queue.*。 */
  translate?(key: string, values?: Record<string, string | number>): string;
  /** 渲染候选及负责人标签头像。 */
  render_avatar?(member: ChatInputMember, class_name: string): ReactNode;
  /** 打开宿主附件预览；省略时由浏览器打开或下载文件。 */
  open_attachment?(attachment: ChatAttachmentResource): void;
  /** 在宿主打开完整快照；省略时由 SDK 浮层展示。 */
  open_reference?(reference: ChatReferenceResource, title: string): void | Promise<void>;
  /** 支持本机文件导航的宿主检查路径可用性；未提供时仅显示位置快照。 */
  check_local_file?(path: string, signal: AbortSignal): Promise<boolean>;
  /** 订阅当前输入目标的引用；返回解除订阅函数。 */
  subscribe_reference?(listener: (reference: ChatReferenceInput) => void): () => void;
  /** 订阅外部成员提及；返回解除订阅函数。 */
  subscribe_mention?(listener: (member: ChatInputMember) => void): () => void;
  /** 向宿主登记定向引用插入能力；返回注销函数。 */
  register_reference_target?(editor_key: string, insert: (reference: ChatReferenceInput) => boolean): () => void;
  /** 向宿主登记待保存草稿的同步出口；返回注销函数。 */
  register_draft_sync?(editor_key: string, flush: () => void): () => void;
}

/** 编辑器内一个附件原子节点的属性。 */
export interface ChatAttachmentNodeAttributes extends ChatInputFile {
  /** 节点在一份草稿中的稳定标识。 */
  attachment_id: string;
}

/** 编辑器内一个引用原子节点的属性。 */
export interface ChatReferenceNodeAttributes {
  /** 任务来源标题，展示时与完整引用正文分开保存。 */
  source_title?: string;
  /** 任务稳定身份，用于区分不同任务交付。 */
  task_id?: string;
  /** 当前引用对应的执行记录时间戳。 */
  run_timestamp?: string;
  /** 消息引用对应的 canonical 消息标识；文件引用不设置。 */
  message_id?: string;
  /** 消息引用在对话中的身份；文件引用不设置。 */
  role?: "user" | "agent";
  /** 文件引用所属的工作区标识；消息引用不设置。 */
  workspace_id?: string;
  /** 文件引用在工作区内的相对路径；消息引用不设置。 */
  relative_path?: string;
  /** 源码选区起始的 1 基行号；渲染预览不设置。 */
  line_start?: number;
  /** 源码选区结束的 1 基行号；渲染预览不设置。 */
  line_end?: number;
  /** Context part 原始语义标签。 */
  tag: string;
  /** 提交时冻结并写入 Session Context Part 的可读文本。 */
  text: string;
  /** 引用胶囊展示的简短文本。 */
  preview_text: string;
}

/** 编辑器内结构化数据原子节点的属性。 */
export interface ChatDataNodeAttributes {
  /** 结构化数据的业务类型。 */
  data_type: string;
  /** canonical JSON 数据。 */
  data: JsonValue;
  /** 可选稳定数据标识。 */
  data_id: string;
}

/** 消息或文件选区向 Chat Composer 插入引用时携带的内容。 */
export type ChatReferenceInput = Omit<ChatReferenceNodeAttributes, "preview_text" | "tag"> & {
  /** Context part 的语义标签；省略时使用消息引用的默认标签。 */
  tag?: string;
};

/** 可由 Slash 菜单执行的一条命令。 */
export interface ChatSlashCommand {
  /** 命令在当前菜单中的稳定标识。 */
  command_id: string;
  /** 菜单主标题。 */
  title: string;
  /** 帮助用户判断用途的简短说明。 */
  description: string;
  /** 用于匹配 Slash 查询的额外关键词。 */
  keywords: string[];
  /** 删除 Slash 查询后执行命令。 */
  run(): void | Promise<void>;
}

/** 当前工作区为编辑器提供的附件读取能力。 */
export interface ComposerAttachments {
  /** 列出当前工作区中可引用的文件。 */
  list_files(): Promise<ChatInputWorkspaceFile[]>;
  /** 读取用户选中的文件并返回可提交的附件内容。 */
  read_file(relative_path: string): Promise<ChatInputFile>;
}

/** 在 PromptInput / WorkInput 中确认修改；提交只更新所属业务文档。 */
export interface ComposerEditMode {
  /** 编辑输入区的辅助技术名称，通过背景色呈现可见状态，不占据顶部空间。 */
  aria_label: string;
  /** 确认按钮的可见文字及可访问名称。 */
  confirm_label: string;
  /** 取消编辑并恢复所属场景的原草稿。 */
  cancel(): void;
}

/** 输入实际外壳的语义与几何属性；组合方在唯一绘制容器上应用，不额外嵌套一层输入背景。 */
export interface ChatInputContainerProps extends HTMLAttributes<HTMLDivElement> {
  /** 草稿编辑事务标记，供共享主题选择编辑态；普通输入省略。 */
  "data-composer-mode"?: "edit";
  /** 展开表面的布局标记，仅在展开时存在，由组合容器直接透传。 */
  "data-composer-expanded"?: true;
  /** 标准完整输入建立 subtle 表面；组合方可按实际页面选择已有 Surface。 */
  "data-surface"?: "subtle";
}

/** 编辑器提供的稳定区域；组合方应持续渲染正文，通过隐藏切换内容以保留编辑实例。 */
export interface PromptInputSurfaceSlots {
  /** 已在正文显示的错误，供状态面板合并同一条提交失败反馈。 */
  error?: string;
  /** 正文可见的提交后请求恢复本编辑器及当前选区，不滚动页面；返回清理函数以在页面切换或卸载时撤销未执行的聚焦。用户已移动焦点、编辑器隐藏或只读时不聚焦。 */
  focus_input: () => void | (() => void);
  /** 应用到实际外壳的语义、尺寸和编辑态；组合方可用稳定 ThemeContainer 承载完整局部主题。 */
  container_props: ChatInputContainerProps;
  /** 编辑器正文、候选与错误；必须持续挂载以保留草稿、选区和附件。 */
  content: ReactNode;
  /** 添加附件的独立 28×28 图标入口；输入页显示，组合方以同尺寸固定槽位替换返回按钮，保持图标中线。紧凑或无附件能力时为空。 */
  add_content: ReactNode;
  /** 输入专属的宿主工具，不含附件入口；组合方应持续挂载，仅在输入页面显示。 */
  toolbar: ReactNode;
  /** 展开入口、宿主状态和发送操作；仅在输入页面显示。 */
  submit: ReactNode;
}

/** 富文本编辑器需要的文档、交互与可组合界面。 */
export interface PromptInputProps {
  /** single 等待当前提交结束；continuous 立即清空并允许并发提交，宿主逐条保存失败与重试状态，不回填草稿。 */
  submission_mode?: "single" | "continuous";
  /** 组合实际外壳、正文和底部操作；须应用 container_props 并持续挂载正文。省略时使用标准输入布局。 */
  render_surface?(slots: PromptInputSurfaceSlots): ReactNode;
  /** 可选宿主展示、翻译与事件绑定；省略时使用 SDK 默认界面。 */
  host?: ChatInputHost;
  /** 单个上传文件的字节上限，默认 20 MiB。 */
  max_attachment_bytes?: number;
  /** 只读展示当前文档；默认允许编辑，不影响常规聊天运行时继续输入。 */
  read_only?: boolean;
  /** 场景尚未满足提交条件；按钮与键盘提交共用此状态，不阻止继续编辑。 */
  submit_disabled?: boolean;
  /** 默认提交时清空；false 保留原文；success 提交期间锁定原文，接收成功后清空，失败保留原文与光标。 */
  clear_on_submit?: boolean | "success";
  /** 是否提供聊天斜杠命令，默认开启；独立文本生成入口可关闭。 */
  slash_commands_enabled?: boolean;
  /** 使用稳定 ID 的多主体提及，复用 members 候选；不选择唯一负责人。 */
  stable_mentions?: boolean;
  /** 文本专用场景拒绝附件、文件引用、外部富节点与拖放；保留原草稿。 */
  text_only?: boolean;
  /** 轻量输入表面，隐藏聊天菜单与工具栏，保留共用 Tiptap 编辑能力。 */
  compact?: boolean;
  /** 任务列表原位样式：单行起始、向下候选、按内容显示提交操作。 */
  task_inline?: boolean;
  /** 轻量表面的主操作文案；标准聊天外观用作发送按钮的可访问名称与提示。 */
  submit_label?: string;
  /** 输入为空时的可选确认操作；用于确认已经生成的草稿。 */
  confirm_empty?: () => Promise<void>;
  /** 空输入确认是否可用，存在未解决问题时关闭。 */
  can_confirm_empty?: boolean;
  /** 输入所属的稳定标识，切换时保存原输入并恢复目标草稿。 */
  editor_key: string;
  /** 当前结构化草稿，外部变更会同步到编辑器。 */
  draft_content: JSONContent;
  /** 普通草稿与编辑事务的文档隔离键；切换时保存待同步内容、撤销旧异步写入并恢复目标文档，保留输入外壳。 */
  draft_scope?: string;
  /** 替换发送入口的编辑确认模式；不改变输入所属会话和侧栏标签标识。 */
  edit_mode?: ComposerEditMode;
  /** 尚未处理的聚焦请求序号；大于 0 且与已处理序号不同时，编辑器挂载后获得键盘焦点。 */
  focus_request?: number;
  /** 空输入时的占位提示。 */
  placeholder: string;
  /** 当前对话是否正在执行，用于提交和停止交互。 */
  busy: boolean;
  /** Main 正在等待当前 Turn 停止，期间保留草稿并防止重复停止或提交。 */
  stopping?: boolean;
  /** 当前是否已有待发送队列，用于准确呈现常规提交的去向。 */
  has_pending_queue?: boolean;
  /** 当前场景是否支持创建暂停队列。 */
  can_queue?: boolean;
  /** 是否启用浏览器拼写检查。 */
  spellcheck_enabled: boolean;
  /** 保存当前输入文档。 */
  update_draft(input: JSONContent): void;
  /** 按提交策略发送；后端持久化成功后用 handoff 发布消息，Promise 不等待 Agent 回复。 */
  send_message(input: JSONContent, mode?: ChatInputSubmitMode, handoff?: ChatInputSubmitHandoff): Promise<void>;
  /** 停止执行；草稿场景不提供此能力。 */
  stop_session?(): Promise<void>;
  /** true 启用浏览器选取、粘贴与拖放；工作区适配器额外提供 @ 文件候选。 */
  attachments?: true | ComposerAttachments;
  /** 接管唯一的添加入口及附件命令；浏览器仍处理直接粘贴与拖放。 */
  on_attach?(): void;
  /** 可通过 @ 引用的成员，未提供时关闭成员选择。 */
  members?: ChatInputMember[];
  /** 用户从 @ 候选中明确选择成员后通知所属场景。 */
  on_select_member?(member: ChatInputMember): void;
  /** 所属聊天场景提供的额外斜杠命令。 */
  commands?: ChatSlashCommand[];
  /** 输入工具栏，由场景组合模型、审批等控制项。 */
  toolbar?: ReactNode;
  /** 右侧发送控制前的宿主工具区；用于上下文用量等只读状态，业务数据由宿主提供。 */
  submit_toolbar?: ReactNode;
  /** 标准输入铺满纵向弹性容器，正文独立滚动，默认 Enter 换行；紧凑输入不展开。 */
  expanded?: boolean;
  /** 请求展开或收起；宿主更新 expanded 或切换承载面板。普通输入有内容才显示入口，展开时始终可收起。 */
  on_expanded_change?(expanded: boolean): void;
  /**
   * 是否以多行书写为主（展开在右侧面板时）。
   *
   * 开启后裸 Enter 只换行，提交必须用修饰键——大输入区的意义就是写长内容。
   */
  multiline_enter?: boolean;
  /**
   * 挂载后是否直接把键盘焦点交给输入框。
   *
   * 展开到面板时开启：用户点展开就是为了打字，进来还要再点一下才能输入是多余的。
   * 正文里的输入框不开：那是页面的一部分，抢焦点会打断用户正在做的其它事。
   */
  auto_focus_on_mount?: boolean;
}

/** 连续聊天输入；提交立即清空，消息级回执和重试由宿主拥有。 */
export type ChatInputProps = Omit<PromptInputProps, "busy" | "stopping" | "stop_session" | "submission_mode" | "clear_on_submit" | "can_queue" | "has_pending_queue" | "edit_mode" | "send_message"> & {
  /** 将独立消息快照交给宿主；Promise 表示接收回执，不等待 Agent 回复，失败由消息状态展示。 */
  send_message(input: JSONContent): Promise<void>;
};

/** Work 输入共享 PromptInput 全部编辑能力，由宿主提供队列、暂停、编辑及 steer 路由。 */
export type WorkInputProps = Omit<PromptInputProps, "submission_mode">;
