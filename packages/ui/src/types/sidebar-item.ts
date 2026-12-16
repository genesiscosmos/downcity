/** 侧栏展示契约；业务导航和数据状态由宿主提供。 */

import type * as React from "react";

/** 行的布局密度：compact 紧凑行，default 标准行，rich 信息行。 */
export type SidebarItemVariant = "compact" | "default" | "rich";

/** 身份图块：icon 为紧凑图标，avatar 为头像，tile 为资源图标。透明功能位：plain 为 16px 字形，disclosure 为 14px 展开箭头。 */
export type SidebarLeadingShape = "icon" | "avatar" | "tile" | "plain" | "disclosure";

/** 允许的行首槽宽。 */
export type SidebarLeadingWidth = 0 | 24 | 32;

/** 主导航项或弱化的次要动作。 */
export type SidebarItemTone = "default" | "secondary";

/** 名称旁的置顶语义；标记只负责展示，操作由宿主菜单提供。 */
export interface SidebarPinProps {
  /** 是否在名称后常显小 pin；icon_only 下随名称隐藏，仍保留可访问语义。 */
  readonly pinned?: boolean;
  /** 置顶状态的本地化读屏文本，默认 Pinned；不用于可见大标签。 */
  readonly pinned_label?: string;
}

/** 可聚焦标签区；原生按钮属性转发到标签按钮。 */
export interface SidebarRowLabelProps extends SidebarPinProps, Omit<React.ComponentPropsWithoutRef<"button">, "title" | "children" | "className" | "onSelect" | "disabled" | "onDoubleClick"> {
  /** 名称与 pin 后的非交互补充内容（如后代计数）；独立保留宽度，不受名称省略影响。 */
  readonly title_suffix?: React.ReactNode;
  /** 主标签；字符串时会自动成为行的 `title` 属性。 */
  readonly title: React.ReactNode;
  /** 附属分类信息（如成员数）；悬停时才显形。 */
  readonly tag?: string;
  /** 名字前的图标。 */
  readonly icon?: React.ReactNode;
  /** 第二行；不传则整个描述行不渲染。 */
  readonly description?: React.ReactNode;
  /** 是否是当前项。 */
  readonly current?: boolean;
  /** `aria-current` 的取值；见 `SidebarItem`。 */
  readonly current_kind?: "page" | "true";
  /** 基调。 */
  readonly tone?: SidebarItemTone;
  /** 是否禁用。 */
  readonly disabled?: boolean;
  /** 标题附加样式。 */
  readonly title_class_name?: string;
  /**
   * 主操作。
   *
   * 带鼠标事件：调用方靠 `shiftKey` 区分「打开」与「多选」（见 Works 会话树），
   * 而这个修饰键只有原生事件里才有。
   */
  on_select?(event: React.MouseEvent<HTMLButtonElement>): void;
  /** 双击；拿到原生事件。 */
  on_double_click?: React.MouseEventHandler<HTMLButtonElement>;
}

/** 通过 SDK Trigger 的 render 属性复用原生按钮，保留其点击区域、焦点和状态标记。 */
type SidebarLeadingTrigger = (button: React.ReactElement) => React.ReactElement;

/** 行首必须有可执行的动作或弹层触发器；提示可与普通点击动作组合。 */
export type SidebarLeadingAction = {
  /** 行首按钮的可访问名称；不使用自定义触发器时也用作原生提示。 */
  readonly label: string;
  /** 控制独立面板的展开语义；由 Menu 或 Popover 管理展开状态时省略。 */
  readonly expanded?: boolean;
} & ({
  /** 点击、Enter 和 Space 共用的独立操作，不调用行的主选择回调。 */
  readonly on_select: () => void;
  /** 可用 TooltipTrigger 等组合已有按钮，不另加可交互的 DOM 外层。 */
  readonly render_trigger?: SidebarLeadingTrigger;
} | {
  /** 由 Menu.Trigger 或 PopoverTrigger 接管操作时无需提供点击回调。 */
  readonly on_select?: never;
  /** 将按钮传给触发器的 render 属性，返回包含触发器及弹层的组合。 */
  readonly render_trigger: SidebarLeadingTrigger;
});

/** 通用侧栏行，独立组合行首、标签、尾随状态与操作。 */
export interface SidebarItemProps extends SidebarPinProps, Omit<React.ComponentPropsWithoutRef<"button">, "title" | "children" | "className" | "onSelect" | "disabled" | "onDoubleClick"> {
  /** 名称与 pin 后的非交互补充内容（如后代计数）；独立保留宽度，不受名称省略影响。 */
  readonly title_suffix?: React.ReactNode;
  /** 仅显示行首，保留行高与头像尺寸；提供 leading_action 时由独立行首按钮响应。 */
  readonly icon_only?: boolean;
  /** 行首右下角的非交互状态标记；适合在 icon_only 时继续表达实时状态。 */
  readonly leading_indicator?: React.ReactNode;
  /** 行变体；决定行高与文字线的档位。 */
  readonly variant: SidebarItemVariant;
  /** 主标签。 */
  readonly title: React.ReactNode;
  /** 是否是主导航或聊天中的当前项；独立于业务面板展开状态。 */
  readonly active?: boolean;
  /** 对应的独立业务面板是否展开；展开行采用 raised 表面与 1px 边框，保留原有内容几何。 */
  readonly panel_expanded?: boolean;
  /** 是否禁用。 */
  readonly disabled?: boolean;
  /** 基调；见 `SidebarItemTone`。 */
  readonly tone?: SidebarItemTone;
  /** 行首节点（图标 / 头像 / 带底块的图标）。 */
  readonly leading?: React.ReactNode;
  /** 行首外观。`rich` 默认使用 avatar，其余行默认使用 icon；功能图标显式选择 plain 或 disclosure。 */
  readonly leading_shape?: SidebarLeadingShape;
  /** 非树行的独立行首操作；省略时图块属于主标签的点击区域。 */
  readonly leading_action?: SidebarLeadingAction;
  /** 树形行。 */
  readonly tree?: SidebarTreeProps;
  /** 可选第二行；仅 rich 会据此切换最小行高。 */
  readonly description?: React.ReactNode;
  /** 尾随元信息（计数、状态文字）。 */
  readonly trailing?: React.ReactNode;
  /** 行自己的操作入口（菜单触发器）；不传则右端不留位置。 */
  readonly menu?: React.ReactNode;
  /**
   * 菜单入口**左侧**的次要动作（通常是图标按钮）。
   *
   * 它排在菜单外面：越常用的动作越靠外，不必瞄内层。两个槽都在右侧固定列里，
   * 因此各行的动作入口仍然对得齐；只给一个时不白占位置。
   */
  readonly actions?: React.ReactNode;
  /** 附属分类信息（如成员数）；悬停时才显形。 */
  readonly tag?: string;
  /**
   * 主操作。
   *
   * 带鼠标事件：调用方靠 `shiftKey` 区分「打开」与「多选」（见 Works 会话树），
   * 而这个修饰键只有原生事件里才有。
   */
  on_select?(event: React.MouseEvent<HTMLButtonElement>): void;
  /** 双击；拿到原生事件，目录树用它做展开/折叠。 */
  on_double_click?: React.MouseEventHandler<HTMLButtonElement>;
  /**
   * `aria-current` 的取值。
   *
   * 导航到另一个页面用 `page`（一级入口、设置分区），
   * 「当前所在的会话」用 `true`——它不是另一个页面，只是同一页里的一个位置。
   */
  readonly current_kind?: "page" | "true";
  /** 标题附加样式。 */
  readonly title_class_name?: string;
  /** 附加类名。 */
  readonly class_name?: string;
}

/** 树行的缩进、图标和独立展开入口。 */
export interface SidebarTreeProps {
  /** 缩进层数；根节点不传或传 0。 */
  readonly indent?: number;
  /** 节点图标（文件夹 / 文件）。**不传就不留图标位**。 */
  readonly icon?: React.ReactNode;
  /**
   * 行首列的自定义节点，占的正是展开箭头那一格（紧凑控件尺寸）。
   *
   * 树行的行首列只放**一样**东西：分支放展开箭头，叶子放自己的入口（如会话的归属头像）。
   * 两者占同一格，因此根节点与叶子的文字仍在同一条线上——这也正是它不叫 `leading`
   * 之外另开一个槽的理由：再多一个槽就会多推出一条文字线。
   *
   * 与 `disclosure` 互斥：同时给两者时以 `disclosure` 为准（展开比归属更要紧）。
   */
  readonly leading?: React.ReactNode;
  /**
   * 展开箭头。
   *
   * 传了它，行内就多一个可点元素——它必须能与行的标签分开点，因此不能住进标签按钮里。
   */
  readonly disclosure?: {
    /** 当前是否展开。 */
    readonly expanded: boolean;
    /** 可访问名称（「展开」「折叠」）；带上下文时由调用方拼好。 */
    readonly label: string;
    /** 切换展开。 */
    on_toggle(): void;
  };
}

/** SidebarRowTitleArea 展示参数。 */
export interface SidebarRowTitleAreaProps extends SidebarPinProps {
  /** 名称与 pin 后的非交互补充内容（如后代计数）；独立保留宽度，不受名称省略影响。 */
  readonly title_suffix?: React.ReactNode;
  /** 主标签。 */
  readonly title: React.ReactNode;
  /** 附属分类信息（如成员数）；悬停时才显形。 */
  readonly tag?: string;
  /** 第二行；不传则整个描述行不渲染。 */
  readonly description?: React.ReactNode;
  /** 基调。 */
  readonly tone?: SidebarItemTone;
  /** 标题附加样式。 */
  readonly title_class_name?: string;
}

/** SidebarRow 展示参数。 */
export interface SidebarRowProps {
  /** 行变体。 */
  readonly variant: SidebarItemVariant;
  /** 是否是主导航或聊天中的当前项。 */
  readonly active?: boolean;
  /** 对应的独立业务面板是否展开；与 active 分开表达，使用 raised 表面与 1px 边框。 */
  readonly panel_expanded?: boolean;
  /** 是否有第二行；只有 `rich` 变体的行高受它影响。 */
  readonly multi_line?: boolean;
  /** 是否是树行（左右内边距 4 + 行内间距 4）。 */
  readonly tree?: boolean;
  /** 附加样式。 */
  readonly class_name?: string;
  /** 行内容。 */
  readonly children: React.ReactNode;
}

/** SidebarSubText 展示参数。 */
export interface SidebarSubTextProps {
  /** 与同级行相同的缩进层数。 */
  readonly indent?: number;
  /** 附加样式。 */
  readonly class_name?: string;
  /** 说明内容。 */
  readonly children: React.ReactNode;
}

/** SidebarDisclosure 展示参数。 */
export interface SidebarDisclosureProps {
  /** 当前是否展开。 */
  readonly expanded: boolean;
  /** 可访问名称。 */
  readonly label: string;
  /** 切换展开。 */
  on_toggle(): void;
  /** 是否禁用。 */
  readonly disabled?: boolean;
}

/** 操作位参数；收起时由共享样式移出布局。 */
export interface SidebarRowActionProps {
  /** 菜单触发器等行内操作。 */ children: React.ReactNode;
}

/** 行首展示参数。 */
export interface SidebarLeadingProps {
  /** 图标或头像。 */ children?: React.ReactNode;
  /** avatar 和 tile 使用 32px 身份槽；icon、plain 和 disclosure 使用 24px 紧凑槽。 */ shape?: SidebarLeadingShape;
  /** 独立于字形尺寸的右下角状态标记，不参与图块裁切。 */ indicator?: React.ReactNode;
  /** 是否保留独立交互入口的无障碍语义。 */ interactive?: boolean;
  /** 附加布局样式。 */ class_name?: string;
}
