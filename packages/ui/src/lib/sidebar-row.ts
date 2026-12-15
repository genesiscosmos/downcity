/**
 * Sidebar 行布局契约：业务面板中的列表项统一使用 agent、default、settings 三种变体。
 *
 * 下述坐标相对业务 Panel 计算，全局 Navbar 位于内容行上方。
 * 内容区左内边距 4px、行内边距 8px，行盒起点 4px、内容起点 12px。
 * 内容区右侧含滚动槽共 12px，平衡窗口左留白与列表内边距。
 * 页面操作与无图标列表项在内容起点对齐。
 * agent 使用 32px 头像槽和 8px 间距，文字起点为 52px；
 * settings 使用 16px 图标槽和 8px 间距，文字起点为 36px。
 * 我的设置与 Power 目录共用 default 行，沿用同一套边距。
 * default 根据实际内容选择无槽、16px 或 32px 槽，保持相同的对齐规则。
 *
 * 树行使用 4px 内边距、24px 展开按钮和紧凑间距，层级缩进由外层承担。
 * 所有行的尺寸、焦点和排版样式均从本模块取得，调用方不单独定义一套几何。
 * 行与嵌套操作的状态颜色由 SDK styles/components/sidebar-item.css 消费主题角色统一绘制。
 */

import { cn } from "./utils";
import type { SidebarItemVariant, SidebarLeadingWidth } from "../types/sidebar-item";
export type { SidebarItemVariant, SidebarLeadingShape, SidebarLeadingWidth } from "../types/sidebar-item";

/** 侧栏内容区基础内边距（px-1）；滚动容器额外补齐右侧视觉间距。 */
export const SIDEBAR_CONTENT_PADDING = 4;

/**
 * 行左右内边距的类名。
 *
 * 由数值生成而不是写 `px-2` / `px-1`：这两个数是行几何的一部分，
 * 写死成类名就与常量脱了钩（改常量不会改样式）。Tailwind 的间距刻度是 0.25rem，
 * 因此 `4 → px-1`、`8 → px-2`。
 */
function sidebar_row_padding_class_name(padding: number): string {
  return padding === 4 ? "px-1" : padding === 8 ? "px-2" : `px-[${padding / 4}rem]`;
}

/** 行右侧内边距的类名；用于只补偿右端内容的场合。 */
function sidebar_row_padding_right_class_name(padding: number): string {
  return padding === 4 ? "pr-1" : padding === 8 ? "pr-2" : `pr-[${padding / 4}rem]`;
}

/** 行自身左右内边距（行首是 32px 大槽的行：头像、单图标）。 */
export const SIDEBAR_ROW_PADDING = 8;

/** 行的纵向内边距。四个变体同值——密度差异由行高表达，不由内边距表达。 */
export const SIDEBAR_ROW_VERTICAL_PADDING = 4;

/** 会话摘要行沿用 40px 最小高度；由共享契约拥有，业务不再写行高字面量。 */
export const sidebar_session_row_class_name = "min-h-(--ui-control-height-40)";

/**
 * 树行的左右内边距：**与纵向同值（4）**。
 *
 * 树行的行首是一个 24px 的箭头，它在 32px 高的行里上下各 4——左右也必须 4，
 * 否则箭头在小方框里看上去偏右（同一元素到四边的距离不等）。
 *
 * 判断依据不是“这一行在哪”，而是“行首那个东西多大”：
 * 32px 的头像需要 8px 才不显拥挤，24px 的箭头只需要 4px。
 */
export const SIDEBAR_TREE_ROW_PADDING = 4;

/**
 * 树行 trailing 内容的右侧补偿。
 *
 * 树行的行内左右内边距是 4（箭头在 24px 格子里四边等距），但 trailing **不是箭头**：
 * 它是文字、状态点这类没有自带内边距的东西，贴到 4px 就顶住了行缘。
 * 补到与普通行一致的 8（`SIDEBAR_ROW_PADDING`），让「行尾内容」在两处落在同一条线上。
 *
 * 带菜单的行不受影响：那时最右是一个 24px 按钮，它自己的内边距已经给出留白。
 */
export const sidebar_tree_trailing_class_name = sidebar_row_padding_right_class_name(SIDEBAR_ROW_PADDING - SIDEBAR_TREE_ROW_PADDING);

/** 行首槽宽：不放槽。 */
export const SIDEBAR_LEADING_NONE = 0;

/** 行首槽宽：单个 16px 图标。 */
export const SIDEBAR_LEADING_ICON = 16;

/** 行首槽宽：头像，或两个 16px 字形。 */
export const SIDEBAR_LEADING_AVATAR = 32;

/** 图标列表沿用完整行的内容起点与头像槽，两侧等距，共 56px。 */
export const SIDEBAR_ICON_LIST_WIDTH = 2 * (SIDEBAR_CONTENT_PADDING + SIDEBAR_ROW_PADDING) + SIDEBAR_LEADING_AVATAR;

/** 图标列表不预留滚动槽，保留完整列表左侧 inset；滚动容器本身保持挂载。 */
export const sidebar_icon_list_class_name = "ui-sidebar-icon-list";

/** 行首槽与文字之间的间距；不放槽时不计。 */
export const SIDEBAR_ROW_TEXT_GAP = 8;

/**
 * 树行里「箭头按钮 → 图标」的间距（4）。
 *
 * 比其它行的行内间距（`SIDEBAR_ROW_TEXT_GAP` = 8）窄一档，因为箭头是一个 **24px 的按钮**，
 * 里面的字形只有 14px——按钮左右各含 5px 内边距。真正看见的间距是 `5 + 间距`：
 * 写 8 就是 13px（比原来的 9px 宽出一半），写 4 才是原来的手感。
 *
 * 换句话说：**间距要从看得见的东西算，而不是从盒子算**。箭头盒自带内边距，
 * 不能当普通图标一样再给它一整份行内间距。
 */
export const SIDEBAR_TREE_CHEVRON_GAP = 4;

/**
 * 树行：缩进、箭头、图标。
 *
 * 树行不是第四种行——它就是 `default` 行（会话行、目录行同一套壳），
 * 只是行首多了一个**能单独点的箭头**、名字前多了一个图标。因此这里只定义这三件事：
 *
 * ```text
 * [▶ 24]─8─[📁 16]─4─名称         有图标（目录）
 * [   24]─8─[📄 16]─4─名称         无箭头但有图标（文件）：箭头位留同宽空位
 * [▶ 24]─8─名称                  无图标（Skill / Task 的树、Workspace 根）
 * ```
 *
 * 箭头 24 是**它的原始值**（`size-(--ui-control-height-24)`，可悬停）：一个小而完整的按钮，
 * 不是一个为了塞进某个槽而被压窄的图标。
 *
 * ## 没有图标就不留位
 *
 * **占位只在“同层里其它节点有图标”时才需要**（如目录与文件并列），
 * 而这个判断调用点自己最清楚：有图标就传 `icon`，没有就什么也不传。
 * 曾经有一个 `reserve_icon` 布尔值让调用点声明“给我留个空位”，结果三个真实调用点里
 * 两个把它当成了“默认要占位”——Skill / Task 的树整列因此多出 20px 空白。
 * 删掉它比留着安全：要占位就显式传一个占位节点，意图写在调用点上。
 */
export const SIDEBAR_TREE_INDENT = 12;

/** 树行的展开箭头按钮宽（`size-(--ui-control-height-24)`）。 */
export const SIDEBAR_TREE_CHEVRON = 24;

/** 树行的节点图标宽。 */
export const SIDEBAR_TREE_ICON = 16;

/** 节点图标与名字之间的间距（图标在名字同一个按钮里，不另立槽）。 */
export const SIDEBAR_TREE_ICON_GAP = 4;

/** 行盒起点相对侧栏左缘的距离：内容区左内边距 8px。 */
export const SIDEBAR_ROW_ORIGIN = SIDEBAR_CONTENT_PADDING;

/** 行内容盒起点（无边框变体）：`8 + 8 = 16`。 */
export const SIDEBAR_ITEM_CONTENT_INSET = SIDEBAR_ROW_ORIGIN + SIDEBAR_ROW_PADDING;


/**
 * 行内容起点。
 *
 * 由常量算出，不写死——它是三条文字线共同的基准，改任何一项都会同步改变它们，
 * `sidebar_row_contract.test.ts` 会盯着这条等式。
 */
export function sidebar_item_content_inset(): number {
  return SIDEBAR_ITEM_CONTENT_INSET;
}

/** 行内文字左缘相对侧栏左缘的距离。 */
export function sidebar_item_text_inset(variant: SidebarItemVariant, leading: SidebarLeadingWidth): number {
  return sidebar_item_content_inset() + leading + (leading === SIDEBAR_LEADING_NONE ? 0 : SIDEBAR_ROW_TEXT_GAP);
}

/**
 * 三条文字线，作为契约的验收值。
 *
 * 硬编码而不是从上面的函数读出来自比：从函数读的话，公式被改成什么都测不出来。
 */
export const SIDEBAR_TEXT_INSETS: Readonly<Record<SidebarItemVariant, number>> = {
  agent: 52,
  default: 12,
  settings: 36,
};

/**
 * 树形的文字线：`4 + 4 + 24 + 4 + 16 + 4 = 56`。
 *
 * 由行盒起点、紧凑行的左右内边距（4，与纵向同值）、箭头、箭头到图标的间距（4）、
 * 图标与图标到文字的间距（4）相加得到，再加 `12 × depth`。
 * 它不是一条新的对齐基准：树行就是 `default` 行，只是行首多了箭头与图标两件东西。
 */
export const SIDEBAR_TREE_TEXT_INSET = SIDEBAR_ROW_ORIGIN + SIDEBAR_TREE_ROW_PADDING + SIDEBAR_TREE_CHEVRON + SIDEBAR_TREE_CHEVRON_GAP + SIDEBAR_TREE_ICON + SIDEBAR_TREE_ICON_GAP;

/**
 * 行高。
 *
 * `default` 的行高比它的槽（32）只多出内边距能容纳的量：
 * 这里的槽指的是**内容**（图标/头像），不是「带内边距的盒子」——
 * 行自身的内边距已经在 `px-2 py-1` 里，不重复计算。
 */
export function sidebar_item_height_class_name(variant: SidebarItemVariant, multi_line = false): string {
  if (variant === "agent") return multi_line ? "min-h-(--ui-control-height-48)" : "min-h-(--ui-control-height-44)";
  return variant === "settings" ? "min-h-(--ui-control-height-40)" : "min-h-(--ui-control-height-32)";
}

/**
 * 常规行的排版骨架：行首是 32px 大槽的行（头像、单图标）。
 *
 * ## `w-full` 必须有
 *
 * 行的主体要么是 `<button>`，要么是 `flex` 的 `<div>`。**按钮不会像 div 那样填满父级**：
 * 它的 `width: auto` 是 shrink-to-fit，不写 `w-full` 就会缩到只剩内容宽——
 * 表现为“这一行的底色只有字那么长”。四个原始实现全都写了 `w-full`，就是这个原因。
 *
 * 代价是 `w-full` + `marginLeft` 会把行盒推出容器右缘（见 `sidebar_tree_indent_style`：
 * 缩进因此由**外层包一层**承担，而不是挂在行自己身上）。
 */
export const sidebar_row_layout_class_name = `group/item flex w-full items-center gap-2 py-1 text-left ${sidebar_row_padding_class_name(SIDEBAR_ROW_PADDING)}`;

/**
 * 树行的排版骨架：行内间距也窄一档（`gap-1` = 4）。
 *
 * 两个都要窄：左右 4（箭头到四边等距），行内间距 4（箭头按钮自带 5px 内边距，
 * 再给一整份 8 就会在箭头和图标之间留出一大段空白）。
 *
 * 树行是唯一用 4px 左右内边距的行：它的行首是一个 24px 的箭头，而 32px 高的行上下各 4，
 * 左右也必须 4，箭头到四边的距离才相等。
 */
export const sidebar_tree_row_layout_class_name = `group/item flex w-full items-center gap-1 py-1 text-left ${sidebar_row_padding_class_name(SIDEBAR_TREE_ROW_PADDING)}`;

/** 侧栏三种行与菜单行共享 12px 圆角，展开描边跟随行轮廓。 */
const row_shape_class_name = "rounded-surface";

/** 侧栏可聚焦行保留键盘操作，不绘制焦点环或原生轮廓。 */
export const sidebar_row_focus_class_name = "outline-none";

/**
 * 行底：排版 + 高度 + 形状 + 底色。**不带键盘焦点环。**
 *
 * 侧栏的行有两种结构，这里的拆分就是为了它们：
 *
 * 1. **单一控件行**：整行就是一个 `<button>`（Power 条目、设置条目、树行的叶子），
 *    使用 `sidebar_item_class_name`，保留聚焦能力并移除原生轮廓。
 * 2. **复合行**：行底是 `<div>`，里面还有多个可聚焦元素（树行的箭头 + 标签 + 操作菜单），
 *    使用 `sidebar_item_base_class_name` 承担底色，内部按钮分别保留键盘操作。
 */
export function sidebar_item_base_class_name(options: {
  /** 行变体。 */
  variant: SidebarItemVariant;
  /** 是否有描述行；只影响 `agent` 变体的行高。 */
  multi_line?: boolean;
  /** 是否是树行：左右内边距 4（与纵向同值）+ 行内间距 4。 */
  tree?: boolean;
  /** 附加样式。 */
  class_name?: string;
}): string {
  return cn(
    options.tree ? sidebar_tree_row_layout_class_name : sidebar_row_layout_class_name,
    sidebar_item_height_class_name(options.variant, options.multi_line),
    row_shape_class_name,
    "dc-surface-row",
    options.class_name,
  );
}

/** 单一控件行完整类名；整行可聚焦，不绘制焦点环。 */
export function sidebar_item_class_name(options: {
  /** 行变体。 */
  variant: SidebarItemVariant;
  /** 是否有描述行；只影响 `agent` 变体的行高。 */
  multi_line?: boolean;
  /** 是否是树行；见 `sidebar_item_base_class_name`。 */
  tree?: boolean;
  /** 附加样式。 */
  class_name?: string;
}): string {
  return cn(sidebar_item_base_class_name(options), sidebar_row_focus_class_name);
}

/**
 * 行首槽：16 / 32 两档。
 *
 * 槽宽是**文字能否对齐的唯一依据**，因此它必须是元素（占位）而不是「图标自己的宽度」。
 * 没有图标的行不能放一个窄一点的槽，只能不放槽——放窄槽等于把文字往左挪，
 * 而放空槽等于把它往右挪，两者都会让同一列表里的文字错开。
 *
 * - 16：单个图标（设置条目）；
 * - 32：头像、带底块的图标（Power）、或「箭头 + 图标」（目录树）。
 */
export function sidebar_leading_class_name(width: Exclude<SidebarLeadingWidth, 0>): string {
  return width === SIDEBAR_LEADING_ICON
    ? "flex h-(--ui-avatar-size-32) w-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4"
    : "flex size-(--ui-avatar-size-32) shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4";
}


/**
 * 头像槽：与 32 槽同宽，但**不声明图标尺寸**。
 *
 * 头像是「自己决定尺寸」的元素（`AgentAvatar` 的约定：尺寸由调用点给、形状由组件给），
 * 而 `[&_svg]:size-*` 是后代选择器，父级一旦声明就会盖掉子级自己的尺寸类
 * （优先级 0,2,0 对 0,1,0），于是「没配头像的 Agent 显示一个小图标」——
 * 同一个 Agent 配不配头像，左侧的视觉重量会差一倍。
 */
export const sidebar_avatar_slot_class_name = "flex size-(--ui-avatar-size-32) shrink-0 items-center justify-center";

/**
 * 面板内容的左右内边距。
 *
 * 它是三条文字线的第一段（行盒起点 = Navbar + 它），因此必须和行一起读：
 * 改这里而不同步行，整个侧栏的文字都会错开。`SidebarContent` 引用它。
 */
export const sidebar_content_class_name = "px-1";

/**
 * 面板标题与分组标签的左内边距。
 *
 * `68 − Navbar 52 = 16`：标题直接住在面板里（不比行多一层内边距），
 * 所以它自己的内边距要把内容内边距与行内边距一起补上。写成字面量也能碰对，
 * 但那样改契约时它不会跟着动。
 */
export const sidebar_heading_class_name = "px-3";

/**
 * 树行箭头位（无箭头时）与图标位（无图标时）的占位。
 *
 * 两个占位都必须存在：没有箭头就不占位，叶子行的图标会比同级目录的图标左移一整个箭头宽；
 * 没有图标就不占位，根节点的名字会在图标列上左移。树的层级感就是靠这些列对齐读出来的。
 */
export const sidebar_tree_chevron_placeholder_class_name = "size-(--ui-control-height-24) shrink-0";
export const sidebar_tree_icon_placeholder_class_name = "size-4 shrink-0";

/**
 * 树行行首的**静态图标**：叶子行自己带的一个图标（如「更多」的下箭头）。
 *
 * 它与展开箭头、归属头像**同格**（`size-(--ui-control-height-24)`），因此这类行的文字与同层其它树行落在同一条线上；
 * 字形取 `size-3.5`——与展开箭头里的字形同尺寸，两种行首在同一格里重量一致。
 *
 * 它**不是按钮**：整行已经是可点的标签按钮，再放一个按钮就成了嵌套。
 * 这也是它不复用 `sidebar_disclosure_class_name` 的原因——那个类自带 hover 反馈，
 * 属于「自己就是一个动作」的箭头；这里的图标不承担任何动作，只是给这一行一个可辨认的行首。
 */
export const sidebar_tree_leading_icon_class_name = "flex size-(--ui-control-height-24) shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5";

/**
 * 树行的展开箭头：一个**完整的小按钮**（`size-(--ui-control-height-24)`、可悬停，不绘制焦点环）。
 *
 * 尺寸与样式与重构前一致：它是行内唯一“自己就是一个动作”的元素，
 * 因此给定整格的命中区与悬停反馈，而不是被压成一条窄缝去迁就某个槽。
 *
 * 它比它所在的标签按钮**先**出现在行里，因此键盘 Tab 会先经过它——这与视觉顺序一致。
 * 点击不停冒泡因为它就是行内最早的动作，而宿主（`SidebarItem`）已经保证了行底不是按钮。
 */
export const sidebar_disclosure_class_name = "dc-button flex size-(--ui-control-height-24) shrink-0 items-center justify-center rounded-control text-muted-foreground outline-none hover:text-foreground [&_svg]:size-3.5";

/** 行主标签：12px（侧栏的紧凑导航档，见 `desktop-type-scale-design.md` §4.1）。 */
export const sidebar_row_title_class_name = "min-w-0 truncate text-xs text-foreground";

/** 行描述：11px（元信息档）；**空描述不渲染这一行**。 */
export const sidebar_row_description_class_name = "min-w-0 truncate text-2xs text-muted-foreground";

/** 行的右侧动作列：宽度固定，因此各行的动作入口互相对齐。 */
export const sidebar_row_action_class_name = "flex size-(--ui-control-height-24) shrink-0 items-center justify-center";

/**
 * 行外副文本（空态 / 加载态说明）的文字档位。
 *
 * 比行描述（`2xs`）再安静一档：它陈述的是“这里现在什么都没有”，
 * 而**不是**某个节点的元信息。用 `3xs`（10px）+ `subtle-foreground`（纯装饰档）——
 * 两者都取自既有令牌，也是它在重构前的实际观感（10px / 50% 弱化）。
 *
 * 它必须比行文字明显轻：副文本如果与行同重，空列表看起来就像有一条“内容”。
 */
export const sidebar_sub_text_class_name = "text-3xs leading-4 text-subtle-foreground";

/**
 * 树形行的左内边距：**整个行盒缩进**，不只是内容。
 *
 * 用 `marginLeft` 而不是 `paddingLeft`：padding 只把内容往右推，行盒本身仍从面板左缘开始——
 * 于是选中 / hover 的底色会从一个比节点更靠左的位置铺开，看起来像“错位的高亮”。
 * margin 把**行盒**（含底色、圆角、悬停区域）整体内缩，子节点才真的“住在父节点里面”。
 *
 * 缩进只改行盒的位置，不改行高，也不改行内内边距：
 * 行内仍是四边等距的 4，箭头才在它的小方框里居中。
 *
 * 返回内联样式而不是拼类名：缩进深度是数据，不是设计档位——
 * 写成 `ml-3`、`ml-6` 这类类名等于在类名里放一个变量，深度一大就无类名可用。
 */
export function sidebar_tree_indent_style(depth: number): { /** 行盒距父级左缘的缩进，单位为 px。 */ marginLeft: number } | undefined {
  return depth === 0 ? undefined : { marginLeft: depth * SIDEBAR_TREE_INDENT };
}

/**
 * 副文本（「正在读取」「空目录」「暂无执行记录」）的缩进：与**同级行的文字**对齐。
 *
 * 它不是行（没有行盒、没有箭头、不可点），因此要自己把两段加起来：
 * 层进（`depth × 12`）+ 行内到文字的距离。
 *
 * ## 为什么按“没有图标”那一档算
 *
 * 树行有两种文字线（有图标 60 / 无图标 40），副文本只能选一条。
 * 选“无图标”：因为需要副文本的场景（空列表、加载中）恰好都是**该层没有图标**的那类——
 * Skill / Task 的树整列没有图标，目录树的空目录说明也不对应某个具体节点。
 *
 * 早先这里写的是 `SIDEBAR_TREE_TEXT_INSET − SIDEBAR_ROW_ORIGIN`，即按“有图标”算，
 * 而图标从“必需”变成“可选”之后，它就把副文本推到了描述对象右边 20px。
 */
export function sidebar_text_indent_style(depth: number): { /** CSS 缩进表达式，随紧凑控件尺寸同步变化。 */ marginLeft: string } {
  return { marginLeft: `calc(${depth * SIDEBAR_TREE_INDENT + SIDEBAR_TREE_ROW_PADDING + SIDEBAR_TREE_CHEVRON_GAP}px + var(--ui-control-height-24))` };
}
