/**
 * Block Mainview、Config、Agent Profile、独立视图、Message 与宿主 UI 注入协议。
 *
 * Agent Profile 通过可选 agent_config 声明单个页签。宿主按已启用 Block 收集，
 * 为页签 ID 添加 Block 命名空间，并注入当前 Agent、业务网关与统一 UI。
 */

import type { CityModelDescriptor, ModelReference } from "@downcity/type";
import type { SessionAgentViewPart, SessionAgentToolPart, SessionViewContent, JsonObject } from "@downcity/type";

import type { ReactNode } from "react";
import type { BlockJsonObject, BlockJsonValue } from "./Json.js";
import type { BlockRendererNotification } from "./BlockNotification.js";
import type { BlockRendererButtonControlProps, BlockRendererUiControls } from "./BlockRendererUiControls.js";

/** Block 业务 UI 调用 Block 级宿主 action 的最小网关。 */
export interface BlockActionGateway {
  /** 调用当前 Block 注册的稳定宿主管理 action。 */
  invoke<Result = BlockJsonValue>(
    action_id: string,
    input?: BlockJsonValue,
  ): Promise<Result>;
}

/** Block Config 调用当前 Block 唯一配置 action 的最小网关。 */
export interface BlockConfigGateway {
  /** 调用当前 Block 的稳定 Config action。 */
  invoke<Result = BlockJsonValue>(
    action_id: string,
    input?: BlockJsonValue,
  ): Promise<Result>;
}

/** Block 首页的集合状态；资源详情通过 ui.open_view 打开。 */
export interface BlockRendererNavigation {
  /** 当前集合的分类、筛选、排序和分页条件。 */
  readonly route: BlockJsonObject;

  /** 替换集合条件，不改变已打开的独立标签。 */
  navigate(route: BlockJsonObject): void;
}

/** 宿主 Toast 的输入。 */
export interface BlockRendererToastInput {
  /** Toast 的语义类型。 */
  readonly type?: "success" | "error" | "info";

  /** 用户可见的主消息。 */
  readonly message: string;

  /** 可选的补充说明。 */
  readonly description?: string;
}

/** 宿主确认对话框的输入。 */
export interface BlockRendererConfirmInput {
  /** 对话框标题。 */
  readonly title: string;

  /** 可选的风险或操作说明。 */
  readonly description?: string;

  /** 可选的确认按钮文案。 */
  readonly action?: string;

  /** 是否使用破坏性操作视觉。 */
  readonly destructive?: boolean;
}

/** Select 的一个稳定选项。 */
export interface BlockRendererSelectOption {
  /** 保存和回传的稳定值。 */
  readonly value: string;

  /** 用户可见名称。 */
  readonly label: string;

  /** 是否禁止选择该选项。 */
  readonly disabled?: boolean;
}

/** Page 布局属性。 */
export interface BlockRendererPageProps {
  /** 整页共享的操作。主页面宿主将其放在标题栏右侧，不随正文滚动。 */
  readonly header_actions?: ReactNode;
  /** 完整页面内的全部业务内容。 */
  readonly children: ReactNode;
  /** 正文布局：默认采用页面留白，detail 让共享详情框架持有全部内容留白；滚动视口始终贴合面板。 */
  readonly layout?: "page" | "detail";
}

/** 宿主 Activity 顺序容器；Blocks 不直接依赖 UI package。 */
export interface BlockRendererActivityProps {
  /** 按业务顺序组合的 ActivityItem。 */
  readonly children: ReactNode;
}

/** 一个稳定事项，必需 Header 与可选的惰性详情由相同 ActivityItem 组合。 */
export interface BlockRendererActivityItemProps {
  /** 来源业务的稳定身份。 */
  readonly item_id: string;
  /** 必需的 ActivityHeader。 */
  readonly header: ReactNode;
  /** 按需构造正文；只有展开时调用并放入同一个 ActivityDetailPanel。 */
  readonly render_detail?: () => ReactNode;
  /** 受控展开选择；Inbox 由当前 selection 控制。 */
  readonly open?: boolean;
  /** 本地展开状态的初始值。 */
  readonly default_open?: boolean;
  /** 请求改变展开状态；宿主可先确认未提交草稿。 */
  readonly on_open_change?: (open: boolean) => void;
  /** 结果 region 的可访问名称；未提供时引用 Header。 */
  readonly detail_label?: string;
}

/** 共享 Header 的描述、元信息和独立控件插槽。 */
export interface BlockRendererActivityHeaderProps {
  /** 标题、图标或领域描述，不在详情中重复。 */
  readonly children: ReactNode;
  /** 外部表单引用的描述 DOM 标识。 */
  readonly description_id?: string;
  /** 可选来源、时间与状态。 */
  readonly metadata?: ReactNode;
  /** 描述行尾部控件，如关闭。 */
  readonly trailing?: ReactNode;
  /** 可选导航操作；按钮与链接不触发展开。 */
  readonly actions?: ReactNode;
  /** 是否显示展开箭头；无详情时始终不显示。 */
  readonly show_chevron?: boolean;
}

/** 同一个共享正文面板；展开生命周期由 ActivityItem 管理。 */
export interface BlockRendererActivityDetailPanelProps {
  /** 已解释的只读内容或宿主表单。 */
  readonly children: ReactNode;
}

/** 通用列表根布局属性；可在完整页面内组合导航与业务列表。 */
export interface BlockRendererListProps {
  /** 列表内的全部内容。 */
  readonly children: ReactNode;

  /** 列表顶部的业务操作。 */
  readonly actions?: ReactNode;

  /** 固定在操作区下方、滚动列表之外的搜索或筛选控件，与列表共用左右对齐线。 */
  readonly toolbar?: ReactNode;

  /** 固定在列表底部、独立于内容滚动区的次要入口，如设置。 */
  readonly footer?: ReactNode;
}

/** 通用列表分区属性。 */
export interface BlockRendererListSectionProps {
  /** 分区的用户可见名称。 */
  readonly label?: ReactNode;

  /** 列表密度；默认使用紧凑行高，comfortable 使用标准行高。 */
  readonly spacing?: "compact" | "comfortable";

  /** 分区内的导航项。 */
  readonly children: ReactNode;
}

/**
 * 通用列表的行外说明属性。
 *
 * 用于加载、空态等不可点击的说明；左缘对齐同级行文字，字号与颜色使用宿主语义令牌。
 */
export interface BlockRendererListHintProps {
  /**
   * 与同级行相同的缩进层数。
   *
   * 只在树里需要：树行有层进，副文本要跟着才能对齐到它要说明的那一层。
   * 不在树里（如分区下的空态）不传，落在面板的内容线上。
   */
  readonly indent?: number;

  /** 说明内容。 */
  readonly children: ReactNode;
}

/** 通用列表项属性。 */
export interface BlockRendererListItemProps {
  /** 资源类型；提供时由宿主选择对应的单色图标，省略时使用 leading。 */
  readonly resource_kind?: "skill" | "mcp";

  /** 导航项名称。 */
  readonly label: ReactNode;

  /** 可选的单行补充说明。 */
  readonly description?: ReactNode;

  /** 可选的左侧视觉元素。 */
  readonly leading?: ReactNode;

  /** 随主操作一起点击的只读状态或数量。 */
  readonly trailing?: ReactNode;

  /** 列表行独立于选择按钮的快捷操作槽，内部控件不会嵌套在选择按钮中。 */
  readonly actions?: ReactNode;

  /** 列表行独立的菜单槽，通常使用 ItemMenu。 */
  readonly menu?: ReactNode;

  /** 当前导航项是否被选中。 */
  readonly active?: boolean;

  /** 是否禁止选择。 */
  readonly disabled?: boolean;

  /** 用户选择导航项时的回调。 */
  readonly on_select: () => void;
}

/** 通用树列表中的一个节点。 */
export interface BlockRendererTreeItemProps {
  /** 树节点的用户可见名称。 */
  readonly label: ReactNode;

  /** 可选的左侧视觉元素；叶子节点未提供时使用宿主默认标记。 */
  readonly leading?: ReactNode;

  /** 可选的右侧数量、状态或操作。 */
  readonly trailing?: ReactNode;

  /** 当前节点在树中的缩进层级，从 0 开始。 */
  readonly depth: number;

  /** 节点语义类型；分支节点用于容纳子项，叶子节点表示最终可选资源。 */
  readonly kind?: "branch" | "leaf";

  /** 当前节点是否被选中。 */
  readonly active?: boolean;

  /** 当前父节点是否展开；提供 `on_toggle` 时显示展开控制。 */
  readonly expanded?: boolean;

  /** 点击展开控制时的回调，不会触发 `on_select`。 */
  readonly on_toggle?: () => void;

  /** 是否禁止选择和展开节点。 */
  readonly disabled?: boolean;

  /** 用户选择节点正文时的回调。 */
  readonly on_select: () => void;
}

/** Item Menu 中的一条操作。 */
export interface BlockRendererItemMenuAction {
  /** 操作在当前菜单内的稳定标识。 */
  readonly action_id: string;

  /** 操作的用户可见名称。 */
  readonly label: ReactNode;

  /** 可选的左侧视觉元素。 */
  readonly leading?: ReactNode;

  /** 是否在当前操作前显示分隔线。 */
  readonly separator_before?: boolean;

  /** 是否使用危险操作视觉。 */
  readonly destructive?: boolean;

  /** 是否禁止执行当前操作。 */
  readonly disabled?: boolean;

  /** 用户选择操作时执行的回调。 */
  readonly on_select: () => void | Promise<void>;
}

/** 宿主统一 Item Menu 的属性。 */
export interface BlockRendererItemMenuProps {
  /** 触发器图标，默认更多。排序菜单可显示独立的排序入口。 */
  readonly icon?: "sort";

  /** 单选菜单当前选中的 action_id；不传时每一项独立执行。 */
  readonly selected_action_id?: string;
  /** 菜单触发器的无障碍名称。 */
  readonly label: string;

  /** 菜单中的全部操作。 */
  readonly actions: readonly BlockRendererItemMenuAction[];

  /** 替换触发器省略号的状态指示；状态说明应同时包含在 label 中，整个按钮仍负责打开菜单。 */
  readonly indicator?: ReactNode;

  /** 是否仅在所属 Item 悬浮或菜单展开时显示触发器；存在 indicator 时保持可见。 */
  readonly reveal_on_hover?: boolean;
}

/** 列表操作区的统一创建菜单属性。 */
export interface BlockRendererCreateMenuProps {
  /** 加号按钮的无障碍名称与悬浮提示。 */
  readonly label: string;

  /** 点击加号后展示的创建类型。 */
  readonly actions: readonly BlockRendererItemMenuAction[];
}

/** Section 布局属性。 */
export interface BlockRendererSectionProps {
  /** 可选的分区标题。 */
  readonly title?: ReactNode;

  /** 可选的分区说明。 */
  readonly description?: ReactNode;

  /** 可选的右侧分区操作。 */
  readonly action?: ReactNode;

  /** 是否为正文提供统一表面。 */
  readonly surface?: boolean;

  /** 分区正文。 */
  readonly children: ReactNode;
}

/** Group 布局属性。 */
export interface BlockRendererGroupProps {
  /** Group 内的行或自定义正文。 */
  readonly children: ReactNode;

  /** 可选的 Group 标题。 */
  readonly label?: ReactNode;

  /** 可选的数量提示。 */
  readonly count?: number;

  /** 可选的 Group 级操作。 */
  readonly action?: ReactNode;

  /** 是否允许折叠。 */
  readonly collapsible?: boolean;

  /** 可折叠时是否默认展开。 */
  readonly default_expanded?: boolean;
}

/** Row 布局属性。 */
export interface BlockRendererRowProps {
  /** 行标题。 */
  readonly label: ReactNode;

  /** 可选的行说明。 */
  readonly description?: ReactNode;

  /** 可选的左侧视觉元素。 */
  readonly leading?: ReactNode;

  /** 可选的右侧值或操作。 */
  readonly trailing?: ReactNode;

  /** 可选的整行点击行为。 */
  readonly on_click?: () => void;

  /** 是否禁止整行交互。 */
  readonly disabled?: boolean;
}

/** Stack 垂直布局属性。 */
export interface BlockRendererStackProps {
  /** 垂直排列的内容。 */
  readonly children: ReactNode;
}

/** Inline 水平布局属性。 */
export interface BlockRendererInlineProps {
  /** 水平排列且允许换行的内容。 */
  readonly children: ReactNode;

  /** 是否让第一个子元素占据剩余空间。 */
  readonly fill?: boolean;
}

/** Toolbar 布局属性。 */
export interface BlockRendererToolbarProps {
  /** 可选的工具栏标题。 */
  readonly title?: ReactNode;

  /** 可选的工具栏说明。 */
  readonly description?: ReactNode;

  /** 可选的左侧视觉元素。 */
  readonly leading?: ReactNode;

  /** 可选的右侧操作。 */
  readonly actions?: ReactNode;
}

/** Tabs 中的一个稳定选项。 */
export interface BlockRendererTabItem {
  /** Tab 的稳定值。 */
  readonly value: string;

  /** Tab 的用户可见名称。 */
  readonly label: ReactNode;

  /** 可选的数量提示。 */
  readonly count?: number;
}

/** Tabs 属性。 */
export interface BlockRendererTabsProps {
  /** 当前选中的稳定值。 */
  readonly value: string;

  /** Tab 组的无障碍名称。 */
  readonly label: string;

  /** 全部 Tab 选项。 */
  readonly items: readonly BlockRendererTabItem[];

  /** 用户切换 Tab 时的回调。 */
  readonly on_value_change: (value: string) => void;

  /** 导航外观；segmented 使用紧凑胶囊，适合列表操作区中的资源类型切换。 */
  readonly variant?: "line" | "segmented";
}

/** CodeBlock 属性。 */
export interface BlockRendererCodeBlockProps {
  /** 要展示的纯文本代码或说明内容。 */
  readonly children: string;
}

/** 安全 Markdown 正文属性。 */
export interface BlockRendererMarkdownProps {
  /** 需要由宿主安全渲染的 Markdown 原文。 */
  readonly text: string;
}

/** Button 属性。 */
export interface BlockRendererButtonProps extends BlockRendererButtonControlProps {
  /** 由宿主绘制的图标动作；children 提供文本回退，aria_label 提供完整名称。 */
  readonly icon?: "add" | "edit" | "undo" | "collapse";

  /** 图标操作的静态文字或状态点；悬停或聚焦列表行时，原位显示操作按钮。 */
  readonly idle_status?: string | BlockRendererStatusDotProps;
  /** 按钮内容。 */
  readonly children: ReactNode;

  /** 点击回调。 */
  readonly on_click?: () => void;

  /** 是否禁止点击。 */
  readonly disabled?: boolean;

  /** 按钮语义样式。 */
  readonly variant?: "ghost" | "default" | "primary" | "outline" | "destructive" | "destructive-solid" | "link";

  /** 显式共享尺寸；default/compact 为 24px，action 为 32px，不随 Renderer 插槽变化。 */
  readonly size?: "compact" | "default" | "action" | "large" | "icon" | "icon-xs" | "icon-lg" | "full";

  /** 可选的原生标题提示。 */
  readonly title?: string;

  /** 图标按钮所需的无障碍名称。 */
  readonly aria_label?: string;
}

/** Input 属性。 */
export interface BlockRendererInputProps {
  /** 当前字符串值。 */
  readonly value: string;

  /** 值变化回调。 */
  readonly on_value_change: (value: string) => void;

  /** 可选占位文本。 */
  readonly placeholder?: string;

  /** 是否禁止输入。 */
  readonly disabled?: boolean;

  /** 输入值类型。 */
  readonly type?: "text" | "password" | "number" | "search";

  /** 数字输入允许的最小值。 */
  readonly minimum?: number;

  /** 数字输入允许的最大值。 */
  readonly maximum?: number;

  /** 是否占满当前表单容器的可用宽度。 */
  readonly fill?: boolean;
}

/** 表单字段布局属性。 */
export interface BlockRendererFieldProps {
  /** 字段的用户可见名称。 */
  readonly label: ReactNode;

  /** 可选的字段用途或填写说明。 */
  readonly description?: ReactNode;

  /** 可选的字段校验错误。 */
  readonly error?: ReactNode;

  /** 字段中承载的输入控件。 */
  readonly children: ReactNode;
}

/** 多行文本输入属性。 */
export interface BlockRendererTextareaProps {
  /** 当前文本值。 */
  readonly value: string;

  /** 文本变化回调。 */
  readonly on_value_change: (value: string) => void;

  /** 可选占位文本。 */
  readonly placeholder?: string;

  /** 是否禁止输入。 */
  readonly disabled?: boolean;

  /** 默认展示的文本行数。 */
  readonly rows?: number;
}

/** Select 属性。 */
export interface BlockRendererSelectProps {
  /** 当前稳定值。 */
  readonly value: string;

  /** 全部可选项。 */
  readonly options: readonly BlockRendererSelectOption[];

  /** 值变化回调。 */
  readonly on_value_change: (value: string) => void;

  /** 是否禁止选择。 */
  readonly disabled?: boolean;

  /** 是否占满当前表单容器的可用宽度。 */
  readonly fill?: boolean;
}

/** Switch 属性。 */
export interface BlockRendererSwitchProps {
  /** 当前是否开启。 */
  readonly checked: boolean;

  /** 开关变化回调。 */
  readonly on_checked_change: (checked: boolean) => void;

  /** 是否禁止切换。 */
  readonly disabled?: boolean;

  /** 开关的无障碍名称。 */
  readonly aria_label: string;
}

/** EmptyState 属性。 */
export interface BlockRendererEmptyStateProps {
  /** 空状态标题。 */
  readonly title: ReactNode;

  /** 可选的空状态说明。 */
  readonly description?: ReactNode;

  /** 可选的空状态图标。 */
  readonly icon?: ReactNode;

  /** 可选的恢复或创建操作。 */
  readonly action?: ReactNode;

  /** 空状态占用空间规格。 */
  readonly size?: "compact" | "default";
}

/** LoadingState 属性。 */
export interface BlockRendererLoadingStateProps {
  /** 加载状态说明。 */
  readonly label: ReactNode;
}

/** Callout 属性。 */
export interface BlockRendererCalloutProps {
  /** Callout 正文。 */
  readonly children: ReactNode;

  /** Callout 语义类型。 */
  readonly tone?: "default" | "warning" | "danger";
}

/**
 * Link 属性。
 *
 * 语义是「去别处」，与 `Button` 的「在这里做一件事」不同，因此单独一个组件：
 * 按钮不会因为跳转就长得像链接，而链接也不应该看起来像按钮。
 */
export interface BlockRendererLinkProps {
  /** 链接文字。 */
  readonly children: ReactNode;

  /** 点击回调；要打开外部页面时由 Block 调用自己的 host action。 */
  readonly on_click: () => void;

  /** 是否在文字后标记「会离开当前界面」。 */
  readonly external?: boolean;

  /** 是否禁止点击。 */
  readonly disabled?: boolean;
}

/** Status 属性。 */
export interface BlockRendererStatusProps {
  /** 状态正文。 */
  readonly children: ReactNode;

  /** 状态语义类型。 */
  readonly tone?: "success" | "warning" | "danger" | "muted";
}

/**
 * Status Dot 属性。
 *
 * 比 `Status` 更轻：只用一个点表达状态，不占文字宽度。适合行尾这类
 * 「扫一眼就知道」的位置，不适合需要读出具体内容的地方。
 */
export interface BlockRendererStatusDotProps {
  /** 状态语义类型，决定点的颜色。 */
  readonly tone: "success" | "warning" | "danger" | "muted";

  /** 无障碍名称；点没有文字，读屏与悬停提示都靠它。 */
  readonly label: string;
}

/** 宿主共享模型控件的最小展示协议；目录和保存仍由 Block 管理。 */
export interface BlockRendererModelSelectorProps {
  /** 当前显式模型；缺省使用 trigger_label 表达跟随 Agent。 */
  readonly selected_model?: ModelReference;
  /** Town 文本模型的只读展示投影，不包含凭据。 */
  readonly models: readonly (Pick<CityModelDescriptor, "id" | "name" | "description" | "modalities" | "tags"> & {
    /** 结构化模型引用。 */
    model: ModelReference;
    /** 来源展示名称。 */
    source_name: string;
  })[];
  /** 读取或保存中禁止重复操作。 */
  readonly loading?: boolean;
  /** 未选择或不可用时的触发器文案。 */
  readonly trigger_label?: string;
  /** 显式来源失效时保留当前引用，不替换为目录内的其他模型。 */
  readonly unavailable?: boolean;
  /** 用户明确选择模型后的持久化回调。 */
  readonly on_select_model: (model: ModelReference) => void | Promise<void>;
}

/** 宿主注入的稳定 UI 组件集合。 */
export interface BlockRendererUiComponents extends BlockRendererUiControls {
  /** 与宿主设置和聊天一致的共享模型选择器。 */
  readonly ModelSelector: (props: BlockRendererModelSelectorProps) => ReactNode;
  /** 通用列表根布局，持有操作区、工具栏、滚动内容与底部入口。 */
  readonly List: (props: BlockRendererListProps) => ReactNode;

  /** 通用列表的标准分区。 */
  readonly ListSection: (props: BlockRendererListSectionProps) => ReactNode;
  /** 通用列表的标准项。 */
  readonly ListItem: (props: BlockRendererListItemProps) => ReactNode;
  /** 通用列表的标准树节点。 */
  readonly TreeItem: (props: BlockRendererTreeItemProps) => ReactNode;
  /** 列表的行外说明，如加载提示与空态。 */
  readonly ListHint: (props: BlockRendererListHintProps) => ReactNode;
  /** Item 的统一操作菜单。 */
  readonly ItemMenu: (props: BlockRendererItemMenuProps) => ReactNode;
  /** 列表操作区中由加号触发的统一创建菜单。 */
  readonly CreateMenu: (props: BlockRendererCreateMenuProps) => ReactNode;
  /** 完整页面根布局。 */
  readonly Page: (props: BlockRendererPageProps) => ReactNode;
  /** 消息活动与 Inbox 共用的有序条目容器。 */
  readonly Activity: (props: BlockRendererActivityProps) => ReactNode;
  /** 稳定身份、展开状态和惰性详情的唯一组合。 */
  readonly ActivityItem: (props: BlockRendererActivityItemProps) => ReactNode;
  /** 条目的描述与展开栏；复用相同交互，内容由业务提供。 */
  readonly ActivityHeader: (props: BlockRendererActivityHeaderProps) => ReactNode;
  /** 相同的正文面板，统一限制最大高度并滚动，正文内层持有留白与默认排版。 */
  readonly ActivityDetailPanel: (props: BlockRendererActivityDetailPanelProps) => ReactNode;
  /** 带标题和表面的内容分区。 */
  readonly Section: (props: BlockRendererSectionProps) => ReactNode;
  /** 统一成组表面。 */
  readonly Group: (props: BlockRendererGroupProps) => ReactNode;
  /** 统一设置行。 */
  readonly Row: (props: BlockRendererRowProps) => ReactNode;
  /** 垂直间距布局。 */
  readonly Stack: (props: BlockRendererStackProps) => ReactNode;
  /** 水平间距布局。 */
  readonly Inline: (props: BlockRendererInlineProps) => ReactNode;
  /** 页面内工具栏。 */
  readonly Toolbar: (props: BlockRendererToolbarProps) => ReactNode;
  /** 页面内的标准 Tab 导航。 */
  readonly Tabs: (props: BlockRendererTabsProps) => ReactNode;
  /** 适合展示说明文件的只读等宽文本块。 */
  readonly CodeBlock: (props: BlockRendererCodeBlockProps) => ReactNode;
  /** 安全渲染静态 Markdown 正文。 */
  readonly Markdown: (props: BlockRendererMarkdownProps) => ReactNode;
  /** 标准按钮。 */
  readonly Button: (props: BlockRendererButtonProps) => ReactNode;
  /** 标准文本或数字输入框。 */
  readonly Input: (props: BlockRendererInputProps) => ReactNode;
  /** 标准表单字段布局。 */
  readonly Field: (props: BlockRendererFieldProps) => ReactNode;
  /** 标准多行文本输入框。 */
  readonly Textarea: (props: BlockRendererTextareaProps) => ReactNode;
  /** 标准单选选择器。 */
  readonly Select: (props: BlockRendererSelectProps) => ReactNode;
  /** 标准二元开关。 */
  readonly Switch: (props: BlockRendererSwitchProps) => ReactNode;
  /** 标准空状态。 */
  readonly EmptyState: (props: BlockRendererEmptyStateProps) => ReactNode;
  /** 标准加载状态。 */
  readonly LoadingState: (props: BlockRendererLoadingStateProps) => ReactNode;
  /** 标准提示块。 */
  readonly Callout: (props: BlockRendererCalloutProps) => ReactNode;
  /** 轻量状态文本。 */
  readonly Status: (props: BlockRendererStatusProps) => ReactNode;
  /** 只用一个点表达状态的轻量标记。 */
  readonly StatusDot: (props: BlockRendererStatusDotProps) => ReactNode;
  /** 跳转到别处的文字链接。 */
  readonly Link: (props: BlockRendererLinkProps) => ReactNode;
}

/** 打开所属 Block 的独立视图；宿主绑定 Block 身份并管理 tab 生命周期。 */
export interface BlockOpenViewInput {
  /** 所属 Block 的 views 中已注册的非空视图标识。 */
  readonly view_id: string;
  /** 资源稳定标识，须包含 Agent、范围等身份信息，供宿主识别同一资源 tab。 */
  readonly resource_key: string;
  /** 宿主 tab 展示的用户可见标题。 */
  readonly title: string;
  /** 传给独立视图的 JSON 输入，包含业务资源身份与读取参数。 */
  readonly input: BlockJsonObject;
}

/** 宿主注入的 Block 界面交互能力。 */
export interface BlockRendererUi {
  /** 当前 Block 功能界面的宿主刷新版本。 */
  readonly revision: number;

  /** 通知同一 Block 的业务界面重新读取业务快照。 */
  invalidate(): void;

  /** 在宿主管理的独立 tab 中打开所属 Block 的视图，不改变工作区或配置路由。 */
  open_view(input: BlockOpenViewInput): void;

  /** 仅在独立视图提供：请求关闭当前标签。关闭被取消时返回 false。 */
  close_view?(): Promise<boolean>;

  /** 仅在独立视图提供：注册当前标签的关闭确认，返回注销函数。切换标签不触发确认。 */
  register_close_guard?(guard: () => boolean | Promise<boolean>): () => void;

  /** 显示非阻塞反馈。 */
  toast(input: BlockRendererToastInput): void;

  /** 显示宿主确认对话框并返回用户选择。 */
  confirm(input: BlockRendererConfirmInput): Promise<boolean>;

  /** 与宿主主题和交互规范一致的组件集合。 */
  readonly components: BlockRendererUiComponents;
}

/** Block 主内容接收的业务属性。 */
export interface BlockMainviewComponentProps {
  /** 已绑定当前 Block 的业务 action 网关。 */
  readonly block: BlockActionGateway;

  /** 由宿主持有的首页集合条件。 */
  readonly navigation: BlockRendererNavigation;

  /** 当前 Block 命名空间内的只读未读通知。 */
  readonly notifications: readonly BlockRendererNotification[];

  /** 宿主提供的反馈能力和 UI 组件。 */
  readonly ui: BlockRendererUi;
}

/** Block Config 接收的属性。 */
export interface BlockConfigComponentProps {
  /** 已绑定当前 Block 身份的 Config action 网关。 */
  readonly config: BlockConfigGateway;

  /** 宿主提供的反馈能力和 UI 组件。 */
  readonly ui: BlockRendererUi;
}

/** Block 自己拥有的业务主内容组件。 */
export type BlockMainviewComponent = (
  props: BlockMainviewComponentProps,
) => ReactNode;

/** Agent 配置页签接收的属性；Agent 身份由宿主提供，业务操作由所属 Block 校验。 */
export interface BlockAgentConfigComponentProps {
  /** 当前正在配置的 Agent 稳定标识。 */
  readonly agent_id: string;
  /** 已绑定所属 Block 的业务 action 网关，与 Page 使用相同的执行入口。 */
  readonly block: BlockActionGateway;
  /** 宿主提供的反馈能力、刷新版本与统一 UI 组件。 */
  readonly ui: BlockRendererUi;
}

/** Block 在 Agent Profile 中提供的独立配置组件。 */
export type BlockAgentConfigComponent = (props: BlockAgentConfigComponentProps) => ReactNode;

/** 单个 Block 注册的 Agent Profile 页签；宿主为 id 添加 Block 命名空间。 */
export interface BlockAgentConfigDefinition {
  /** 所属 Block 内稳定且非空的页签标识，例如 skills。 */
  readonly id: string;
  /** 页签直接展示的非空名称，由 Block 提供。 */
  readonly label: string;
  /** 宿主选择此页签时挂载的 React 组件。 */
  readonly component: BlockAgentConfigComponent;
}

/** 独立视图属性；资源由业务输入指定，Block 身份与 tab 生命周期由宿主持有。 */
export interface BlockViewComponentProps {
  /** 宿主实际展示该资源视图；保留挂载的隐藏标签为 false。省略时按可见处理。 */
  readonly visible?: boolean;
  /** 打开视图时的 JSON 输入，包含读取目标资源所需的业务参数。 */
  readonly input: BlockJsonObject;
  /** 已绑定所属 Block 的业务 action 网关。 */
  readonly block: BlockActionGateway;
  /** 宿主提供的反馈能力、刷新版本与统一 UI 组件。 */
  readonly ui: BlockRendererUi;
}

/** 由宿主在独立 tab 中渲染的 Block 业务视图。 */
export type BlockViewComponent = (props: BlockViewComponentProps) => ReactNode;

/** Block 独立视图声明，只属于 Renderer，不构成 block.json 的独立能力。 */
export interface BlockViewDefinition {
  /** 所属 Block 内唯一且非空的视图标识，例如 skill_detail。 */
  readonly id: string;
  /** 可选的用户可见视图名称；具体资源 tab 标题由 open_view 提供。 */
  readonly label?: string;
  /** 宿主打开此视图时挂载的 React 组件。 */
  readonly component: BlockViewComponent;
}

/** Block 自己拥有的 Config 组件。 */
export type BlockConfigComponent = (
  props: BlockConfigComponentProps,
) => ReactNode;

/**
 * 消息组件请求宿主渲染一段 Markdown 的输入。
 *
 * 结构化内容里常夹着正文段落、表格与图表，而「Markdown 方言」属于宿主：表格交给哪个
 * 解析器、围栏图表怎么渲染、本地图片如何解析、是否清洗 HTML，都只有宿主知道。
 * Block 因此不自己实现排版，只声明这段文字的相对重要性，由宿主给出实际样式。
 *
 * 四个字段都是必填：Block 侧总能给出确定取值，留下可选字段只会让双方对缺省含义各说各话。
 */
export interface BlockMarkdownRenderRequest {
  /** 需要由宿主安全渲染的 Markdown 原文。 */
  readonly text: string;

  /** 语义字号档位；small 用于紧凑说明，body 为正文，large 用于强调段落。 */
  readonly size: "small" | "body" | "large";

  /** 是否使用强调字重；对应正文里需要被一眼看到的标签或结论语。 */
  readonly heavy: boolean;

  /** 容器表面：clear 不画外壳，card 描边，sunk 为下沉表面。 */
  readonly variant: "clear" | "card" | "sunk";

  /** 内容仍在逐块生成；宿主据此允许未闭合语法并抑制中途的失败态。 */
  readonly streaming: boolean;
}

/** 消息组件的受限宿主端口，不提供任意业务执行能力。 */
export interface BlockViewMessageComponentProps {
  /** 仅正式消息可绑定，由宿主核对原消息及静态动作；不会提交用户消息。 */
  readonly activate_button?: (input: import("@downcity/type").JsonObject) => Promise<void>;
  /** 已持久化的 Block 内容，身份由 Session 分配。 */
  readonly part: SessionAgentViewPart;
  /** 纯展示预览尚未由 Action 发布，不允许提交或保存为成功内容。 */
  readonly preview?: boolean;
  /** 当前内容所属 Session。 */
  readonly session_id: string;
  /** 当前内容所属 Message。 */
  readonly message_id: string;
  /** 解析展示资源地址；本地文件权限由宿主协议检查，不授予任意文件读取。 */
  readonly resolve_resource?: (source: string) => string | null;
  /**
   * 渲染一段 Markdown 正文；提供后 Block 的结构化内容与宿主正文使用同一种方言。
   *
   * 不提供时 Block 退回自己注册的上游 Markdown 组件，能力较弱（表格与围栏图表缺失），
   * 但足以让 Renderer 在没有宿主的场景（测试、独立预览）继续工作。
   */
  readonly render_markdown?: (request: BlockMarkdownRenderRequest) => ReactNode;
  /** 读取当前 Part 的本地视图状态；不得视为业务事实。 */
  readonly read_state: () => JsonObject | null;
  /** 保存当前 Part 的本地视图状态。 */
  readonly save_state: (state: JsonObject) => void;
  /** 图片或正式界面渲染失败的窄反馈端口；宿主绑定当前消息，预览不提供，不代表用户提交或发起新轮。 */
  readonly resource_failure?: (input: {
    /** 当前界面真实消费的原始图片源，宿主重新核对，不接收任意错误正文。 */
    source: string;
    /** 该界面当前有界状态，用于核对交互后出现的资源，不能指定消息或目标 Turn。 */
    values: JsonObject;
  } | {
    /** 仅已发布原生 IUI 的渲染失败类别，不携带脚本、异常正文或控件值。 */
    render_failure: "duplicate_key" | "invalid_frame";
  }) => Promise<{ /** delivered 为原轮持久化接收；saved 为保留给后续会话上下文。 */ status: string }>;
  /** 将显式用户操作提交到所属 Block；宿主绑定来源，接收成功不代表执行完成。 */
  readonly submit_action: (input: import("@downcity/type").UIActionSubmission) => Promise<void>;
}

/** Block 消息组件，仅解释所属 Block 的内容。 */
export type BlockViewMessageComponent = (props: BlockViewMessageComponentProps) => ReactNode;

/** 单一 Renderer 入口声明的固定 UI 插槽。 */
export interface BlockRendererDefinition {
  /** 后台结果的独立只读投影；可返回 null 隐藏内部事件。 */
  readonly input?: import("./BlockInputRenderer.js").BlockInputRenderer;
  /** 操作过程的纯文本描述与按需挂载的详情；允许单独注册。 */
  readonly activity?: import("./BlockActivityRenderer.js").BlockActivityRenderer;

  /** 全宽业务主页面。 */
  readonly mainview?: BlockMainviewComponent;

  /** 设置中心内由宿主绑定当前 Block 的独立配置界面。 */
  readonly config?: BlockConfigComponent;

  /** 已启用 Block 自动贡献到 Agent Profile 的页签，无需 block.json 能力标记。 */
  readonly agent_config?: BlockAgentConfigDefinition;

  /** 可由 ui.open_view 打开的独立业务视图，无需 block.json 能力标记。 */
  readonly views?: readonly BlockViewDefinition[];

  /** 回复正文中的结构化内容；允许只注册此插槽。 */
  readonly view?: BlockViewMessageComponent;

  /** 从当前 Block 的输入快照派生只读预览；无副作用，不持有 Session 或执行工具。 */
  readonly preview?: (tool: SessionAgentToolPart) => SessionViewContent | null;
}
