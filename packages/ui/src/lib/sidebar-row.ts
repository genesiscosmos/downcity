/**
 * Sidebar 行布局契约：业务面板中的列表项统一使用 compact、default、rich 三种变体。
 *
 * 下述坐标相对业务 Panel 计算，全局 Navbar 位于内容行上方。
 * 行盒起点距面板左缘 4px。compact 四边各留 4px，行首槽与文字之间留 6px，
 * 无图标时文字起点为 8px，有 24px 功能图标或紧凑身份图块时为 38px。
 * rich 和 default 沿用左右 8px、间距 8px，带标准行首时文字起点分别为 52px 和 44px。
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

/** rich 与 default 行的水平内边距。 */
export const SIDEBAR_ROW_PADDING = 8;

/** compact 单行的 24px 图标和操作位距外沿均为 4px。 */
export const SIDEBAR_COMPACT_ROW_PADDING = 4;

/** compact 标题与相邻槽位的间距；缺少槽位时由 flex 同时消除间距。 */
export const SIDEBAR_COMPACT_TEXT_GAP = 6;

/** 行的纵向内边距。三个变体同值——密度差异由行高表达，不由内边距表达。 */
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

/** 行首槽宽：24px 紧凑图块承载 16px 字形。 */
export const SIDEBAR_LEADING_ICON = 24;

/** 行首槽宽：头像或标准资源图块。 */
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

/** 树行缩进按层累加。箭头与节点图块各占 24px，中间留 4px；没有图标时不占位。 */
export const SIDEBAR_TREE_INDENT = 12;

/** 树行的展开箭头按钮宽（`size-(--ui-control-height-24)`）。 */
export const SIDEBAR_TREE_CHEVRON = 24;

/** 树行的节点图块宽，字形保持 16px。 */
export const SIDEBAR_TREE_ICON = 24;

/** 节点图标与名字之间的间距（图标在名字同一个按钮里，不另立槽）。 */
export const SIDEBAR_TREE_ICON_GAP = 4;

/** 行盒起点相对侧栏左缘的距离：内容区左内边距 4px。 */
export const SIDEBAR_ROW_ORIGIN = SIDEBAR_CONTENT_PADDING;

/** rich、default 行的内容起点，也是面板标题的参考位置。 */
export const SIDEBAR_ITEM_CONTENT_INSET = SIDEBAR_ROW_ORIGIN + SIDEBAR_ROW_PADDING;

/** 行首内容相对面板的起点；树行缩进由独立的树布局计算。 */
export function sidebar_item_content_inset(variant: SidebarItemVariant = "default"): number {
  return variant === "compact" ? SIDEBAR_ROW_ORIGIN + SIDEBAR_COMPACT_ROW_PADDING : SIDEBAR_ITEM_CONTENT_INSET;
}

/** 行内文字左缘相对侧栏左缘的距离。 */
export function sidebar_item_text_inset(variant: SidebarItemVariant, leading: SidebarLeadingWidth): number {
  const gap = variant === "compact" ? SIDEBAR_COMPACT_TEXT_GAP : SIDEBAR_ROW_TEXT_GAP;
  return sidebar_item_content_inset(variant) + leading + (leading === SIDEBAR_LEADING_NONE ? 0 : gap);
}

/** 各变体的基准文字线，compact 使用无图标起点。 */
export const SIDEBAR_TEXT_INSETS: Readonly<Record<SidebarItemVariant, number>> = {
  rich: sidebar_item_text_inset("rich", SIDEBAR_LEADING_AVATAR),
  compact: sidebar_item_text_inset("compact", SIDEBAR_LEADING_NONE),
  default: sidebar_item_text_inset("default", SIDEBAR_LEADING_ICON),
};

/**
 * 树形的文字线：`4 + 4 + 24 + 4 + 24 + 4 = 64`。
 *
 * 由行盒起点、紧凑行的左右内边距（4，与纵向同值）、箭头、箭头到图标的间距（4）、
 * 图标与图标到文字的间距（4）相加得到，再加 `12 × depth`。
 * 它不是一条新的对齐基准：树行就是 `compact` 行，只是行首多了箭头与图标两件东西。
 */
export const SIDEBAR_TREE_TEXT_INSET = SIDEBAR_ROW_ORIGIN + SIDEBAR_TREE_ROW_PADDING + SIDEBAR_TREE_CHEVRON + SIDEBAR_TREE_CHEVRON_GAP + SIDEBAR_TREE_ICON + SIDEBAR_TREE_ICON_GAP;

/** 紧凑行 32px 高度可容纳 24px 图块和上下各 4px 的留白。 */
export function sidebar_item_height_class_name(variant: SidebarItemVariant, multi_line = false): string {
  if (variant === "rich") return multi_line ? "min-h-(--ui-control-height-48)" : "min-h-(--ui-control-height-44)";
  return variant === "default" ? "min-h-(--ui-control-height-40)" : "min-h-(--ui-control-height-32)";
}

/**
 * 常规行的排版骨架：行首可选 24px 或 32px 图块。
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

/** 单行功能图标与操作共享四边等距的槽位；6px 的文字间距独立于树行。 */
const sidebar_compact_row_layout_class_name = `group/item ui-sidebar-item-compact flex w-full items-center gap-1.5 py-1 text-left ${sidebar_row_padding_class_name(SIDEBAR_COMPACT_ROW_PADDING)}`;

/** 树行的展开按钮与节点图块之间只需 4px。 */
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
  /** 是否有描述行；只影响 `rich` 变体的行高。 */
  multi_line?: boolean;
  /** 是否是树行：左右内边距 4（与纵向同值）+ 行内间距 4。 */
  tree?: boolean;
  /** 附加样式。 */
  class_name?: string;
}): string {
  return cn(
    options.tree ? cn(sidebar_tree_row_layout_class_name, options.variant === "compact" && "ui-sidebar-item-compact")
      : options.variant === "compact" ? sidebar_compact_row_layout_class_name : sidebar_row_layout_class_name,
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
  /** 是否有描述行；只影响 `rich` 变体的行高。 */
  multi_line?: boolean;
  /** 是否是树行；见 `sidebar_item_base_class_name`。 */
  tree?: boolean;
  /** 附加样式。 */
  class_name?: string;
}): string {
  return cn(sidebar_item_base_class_name(options), sidebar_row_focus_class_name);
}

/** 行首槽只确定外部尺寸，头像、字形与右下角标记的绘制互不影响。 */
export function sidebar_leading_class_name(width: Exclude<SidebarLeadingWidth, 0>): string {
  return width === SIDEBAR_LEADING_ICON
    ? "flex size-(--ui-control-height-24) shrink-0 items-center justify-center"
    : sidebar_avatar_slot_class_name;
}

/** 标准身份槽在完整与折叠侧栏中使用相同尺寸。 */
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
export const sidebar_tree_icon_placeholder_class_name = "size-(--ui-control-height-24) shrink-0";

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
 * 树行有两种文字线（有图标 64 / 无图标 36），副文本只能选一条。
 * 选“无图标”：因为需要副文本的场景（空列表、加载中）恰好都是**该层没有图标**的那类——
 * Skill / Task 的树整列没有图标，目录树的空目录说明也不对应某个具体节点。
 *
 * 早先这里写的是 `SIDEBAR_TREE_TEXT_INSET − SIDEBAR_ROW_ORIGIN`，即按“有图标”算，
 * 而图标从“必需”变成“可选”之后，它就把副文本推到了描述对象右边 20px。
 */
export function sidebar_text_indent_style(depth: number): { /** CSS 缩进表达式，随紧凑控件尺寸同步变化。 */ marginLeft: string } {
  return { marginLeft: `calc(${depth * SIDEBAR_TREE_INDENT + SIDEBAR_TREE_ROW_PADDING + SIDEBAR_TREE_CHEVRON_GAP}px + var(--ui-control-height-24))` };
}
