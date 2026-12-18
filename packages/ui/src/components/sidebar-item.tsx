/**
 * 侧栏行通用展示层：行底、独立标签按钮、树箭头和操作位共用一条渲染路径。
 * 只接收展示内容及交互回调，不持有导航、业务状态或未读数据。
 * 原生 button 属性与 ref 转发到标签按钮，供菜单触发器组合。
 */

import { use_surface } from "./surface-provider";
import * as React from "react";
import { TbChevronRight, TbPinFilled } from "react-icons/tb";
import { cn } from "../lib/utils";
import { SidebarLeading } from "./sidebar-leading";
import {
  sidebar_disclosure_class_name,
  sidebar_item_base_class_name,
  sidebar_row_action_class_name,
  sidebar_row_description_class_name,
  sidebar_row_focus_class_name,
  sidebar_row_title_class_name,
  sidebar_sub_text_class_name,
  sidebar_text_indent_style,
  sidebar_tree_chevron_placeholder_class_name,
  sidebar_tree_indent_style,
  sidebar_tree_trailing_class_name,
} from "../lib/sidebar-row";

import type {
  SidebarRowLabelProps,
  SidebarItemProps,
  SidebarRowTitleAreaProps,
  SidebarRowProps,
  SidebarSubTextProps,
  SidebarDisclosureProps,
  SidebarRowActionProps,
} from "../types/sidebar-item";

/**
 * 行的文字区：标题 + 可选描述，**纵向两行**。
 *
 * 标题与描述是两个块级元素；若它们的父级是 `flex items-center`，它们就会变成
 * **并排的 flex 项**——看起来就是「两个内容挤在一行」。要两行，必须让这一层自己是一列。
 *
 * 描述与标题的间距 `mt-1`（4）不是随手取的：`rich` 双行的行高正是用它算的
 * （名称 16 + 4 + 描述 15 = 35 → 48），改这里必须同步行高。
 */
function SidebarRowTitleArea({ title, title_suffix, tag, description, pinned = false, pinned_label = "Pinned", tone = "default", title_class_name }: SidebarRowTitleAreaProps) {
  return <span className="min-w-0 flex-1">
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={cn("inline-flex min-w-0 shrink items-center gap-1.5", tag ? "max-w-[55%]" : "max-w-full")}>
        <span className={cn(sidebar_row_title_class_name, "min-w-0 shrink", tone === "secondary" && "text-muted-foreground group-hover/item:text-foreground", title_class_name)}>{title}</span>
        {pinned ? <span data-sidebar-pin="" data-tone="neutral" data-emphasis="strong" title={pinned_label} className="dc-tag inline-flex size-4 shrink-0 items-center justify-center">
          <TbPinFilled aria-hidden="true" className="size-2.5" />
          <span className="sr-only">{`, ${pinned_label}`}</span>
        </span> : null}
      </span>
      {title_suffix != null ? <span data-sidebar-title-suffix="" className="flex shrink-0 items-center">{title_suffix}</span> : null}
      {/* 元信息（如成员数）不抢主标签：悬停或键盘聚焦时才让位给它。 */}
      {tag ? <span className="dc-tag max-w-36 shrink truncate rounded-chip px-1.5 py-0.5 text-2xs leading-none opacity-0 dc-hover-reveal group-hover/item:opacity-100 group-focus-within/item:opacity-100">{tag}</span> : null}
    </span>
    {/* 空描述不渲染第二行：它不该在列表里变成一排「暂无描述」。 */}
    {description ? <span className={cn("mt-1 flex min-w-0 items-center", sidebar_row_description_class_name)}>{description}</span> : null}
  </span>;
}

/**
 * 行底：底色 + 高度 + 圆角，**不带键盘焦点环**。
 *
 * 行底是 `<div>`，可点的是里面的标签按钮——这样行内可以再放别的按钮（树形箭头、操作菜单、
 * 或一个可点的头像），而不会嵌套按钮。
 *
 * `SidebarItem` 用它；需要自建行的场合（如主体行的行首是个开关）也用它，
 * 这样两条路径的底色、行高、圆角仍然同源。
 */
export function SidebarRow({ variant, active = false, panel_expanded = false, multi_line, tree = false, class_name, children }: SidebarRowProps) {
  const region_surface = use_surface("MainView");
  return <div data-sidebar-item="" data-active={active ? "true" : undefined} data-panel-expanded={panel_expanded || undefined} data-surface={panel_expanded ? region_surface : undefined} className={cn(sidebar_item_base_class_name({ variant, multi_line, tree }), class_name)}>{children}</div>;
}

/**
 * 行内可聚焦的标签区：标题 + 可选描述。
 *
 * 它自己的元素是 `<button>`，因此**标题与描述是纯文字**——描述不能是控件，
 * 否则读屏会把一段说明读成按钮名。
 *
 * `icon` 是名字前的图标（树行的节点图标），它**住在这个按钮里**：点文件夹图标也展开/打开，
 * 与重构前的行为一致——把图标做成不可点的装饰槽，会让行的左半部分看似可点而实际不是。
 */
export const SidebarRowLabel = React.forwardRef<HTMLButtonElement, SidebarRowLabelProps>(function SidebarRowLabel({ title, title_suffix, tag, icon, description, pinned = false, pinned_label = "Pinned", current = false, current_kind = "page", tone = "default", disabled = false, title_class_name, on_select, on_double_click, ...rest }, ref) {
  return <button
    data-sidebar-label=""
    type="button"
    disabled={disabled}
    aria-current={current && !disabled ? current_kind : undefined}
    onClick={on_select}
    onDoubleClick={on_double_click}
    title={typeof title === "string" ? title : undefined}
    className={cn("flex min-w-0 flex-1 items-center gap-1 self-stretch bg-transparent text-left", sidebar_row_focus_class_name)}
    {...rest}
    aria-label={rest["aria-label"] ? `${rest["aria-label"]}${pinned ? `, ${pinned_label}` : ""}` : undefined}
    ref={ref}
  >
    {icon ? <SidebarLeading shape="icon">{icon}</SidebarLeading> : null}
    <SidebarRowTitleArea title={title} title_suffix={title_suffix} tag={tag} description={description} pinned={pinned} pinned_label={pinned_label} tone={tone} title_class_name={title_class_name} />
  </button>;
});

/**
 * 行右端的操作位：显示时宽度为 紧凑控件尺寸；入口收起时由共享样式一起移出布局。
 */
export function SidebarRowAction({ children }: SidebarRowActionProps) {
  return <span data-sidebar-actions="" className={sidebar_row_action_class_name}>{children}</span>;
}
/**
 * 行外副文本：「正在读取」「空目录」这类挂在行旁边的说明。
 *
 * 它不是行（没有行底、没有箭头、不可点），但必须与同级行的**文字**对齐——
 * 也就是要越过箭头那一列。字号与颜色取契约里的副文本档（比行描述再安静一档）。
 */
export function SidebarSubText({ indent = 0, class_name, children }: SidebarSubTextProps) {
  return <div className={cn("flex items-center gap-1.5 py-1.5", sidebar_sub_text_class_name, class_name)} style={sidebar_text_indent_style(indent)}>{children}</div>;
}

/**
 * 侧栏的一行。
 *
 * 三种变体（`compact` / `default` / `rich`）× 两种内容（有无行内菜单、有无树形箭头），
 * 都由这一个组件覆盖；调用方只描述内容，不描述几何。
 *
 * ## `ref` 与其余 button 属性必须真的落到标签按钮上
 *
 * 它们不是可选装饰：`<DropdownMenuTrigger asChild><SidebarItem /></DropdownMenuTrigger>`
 * 会把自己的 `onClick` 与 `ref` 合并到子元素上（Base UI 靠这个拿锚点、靠那个开合菜单）。
 * 早先这里把它们解构出来后没再用，菜单因此永远打不开——而界面上看不出任何异常。
 */
export const SidebarItem = React.forwardRef<HTMLButtonElement, SidebarItemProps>(function SidebarItem({
  variant,
  id,
  title,
  title_suffix,
  active = false,
  panel_expanded,
  pinned = false,
  pinned_label = "Pinned",
  disabled = false,
  tone = "default",
  leading,
  leading_shape,
  leading_action,
  icon_only = false,
  leading_indicator,
  tree,
  description,
  trailing,
  menu,
  actions,
  tag,
  on_select,
  on_double_click,
  current_kind = "page",
  title_class_name,
  class_name,
  ...rest
}, ref) {
  // 只有 `rich` 根据描述切换最小行高；`compact` 和 `default` 保持各自的高度档位。
  const multi_line = variant === "rich" && description != null && description !== "";

  /**
   * 行首：树行的箭头 / 普通行的节点。
   *
   * 树行没有箭头时占一个**同宽空位**——它与有箭头的兄弟节点并列，不占位就会错开一列。
   * 这个占位由组件自己做（它总是成立），不像图标位那样需要调用点声明。
   */
  // 树的折叠列与身份按钮独立，叶节点保留同宽的折叠列。
  const tree_control = tree
    ? (tree.disclosure
      ? <SidebarDisclosure expanded={tree.disclosure.expanded} label={tree.disclosure.label} on_toggle={tree.disclosure.on_toggle} disabled={disabled} />
      : tree.leading !== undefined
        ? tree.leading
        : <span aria-hidden="true" className={sidebar_tree_chevron_placeholder_class_name} />)
    : null;
  const leading_node = leading != null && leading !== false
      ? <SidebarLeading shape={leading_shape ?? (variant === "rich" ? "avatar" : "icon")} indicator={leading_indicator}>{leading}</SidebarLeading>
      : null;
  // 身份图块始终独立命中。未绑定动作时，按钮只提供交互反馈，名称沿用主标签。
  const has_leading_button = leading_node != null;
  const action = has_leading_button ? leading_action : undefined;
  const generated_id = React.useId();
  const label_id = id ?? (has_leading_button && !action ? generated_id : undefined);
  const ghost = leading_shape === "disclosure" || leading_shape === "plain";
  let leading_content = leading_node;
  if (has_leading_button) {
    const button = <button type="button" data-sidebar-leading-action="" disabled={disabled}
      data-variant={ghost ? "ghost" : undefined}
      aria-labelledby={action ? undefined : label_id}
      aria-label={action && pinned ? `${action.label}, ${pinned_label}` : action?.label}
      title={action?.render_trigger ? undefined : action?.label} aria-expanded={action?.expanded}
      onClick={event => { event.stopPropagation(); action?.on_select?.(); }}
      className={cn(ghost ? sidebar_disclosure_class_name
        : "flex shrink-0 items-center justify-center bg-transparent", sidebar_row_focus_class_name)}>{leading_node}</button>;
    leading_content = action?.render_trigger && !disabled ? action.render_trigger(button) : button;
  }
  /** 树行名字前的图标；不传就没有（占位是调用点的事）。 */
  const inline_icon = tree?.icon ?? null;

  /**
   * 行的内容。三个位置职责固定：
   *
   * ```text
   * [行首]  标题 + 描述              [尾随] [操作位]
   * ```
   *
   * 行底是 `<div>`，可点的是里面那个标签按钮——**永远如此**，不因“有没有菜单”而变。
   * 这样两条历史分支的分叉（丢 `w-full`、标题排成一行）在结构上就不可能再发生。
   */
  // 收窄时保留标签供行首引用，但隐藏的标签不再接收点击或键盘焦点。
  const content = <>
    {tree_control}
    {leading_content}
    <SidebarRowLabel
      id={label_id}
      inert={icon_only && has_leading_button}
      tabIndex={icon_only && has_leading_button ? -1 : undefined}
      title={title}
      title_suffix={title_suffix}
      pinned={pinned}
      pinned_label={pinned_label}
      icon={inline_icon}
      description={description}
      tag={tag}
      current={active}
      current_kind={current_kind}
      aria-expanded={!action ? panel_expanded : undefined}
      tone={tone}
      disabled={disabled}
      title_class_name={title_class_name}
      on_select={on_select}
      on_double_click={on_double_click}
      // 原生 button 属性与 ref 转给标签按钮：它才是行里那个可聚焦元素，
      // 也是 `asChild` 合并 onClick / ref 的目标。
      aria-label={icon_only && typeof title === "string" ? title : undefined}
      {...rest}
      ref={ref}
    />
    {/* 树行的行内左右内边距是 4（箭头要四边等距），而 trailing 不是箭头：
        文字与状态点没有自带内边距，贴到 4px 就顶住了行缘。这里补回普通行的 8px。 */}
    {trailing != null ? <span className={cn("ui-sidebar-item-trailing shrink-0 text-2xs text-muted-foreground", tree !== undefined && sidebar_tree_trailing_class_name)}>{trailing}</span> : null}
    {actions !== undefined || menu !== undefined ? <span data-sidebar-actions="" inert={icon_only} aria-hidden={icon_only || undefined} className="ui-sidebar-item-actions flex shrink-0 items-center gap-0.5">
      {actions}
      {menu !== undefined ? <SidebarRowAction>{menu}</SidebarRowAction> : null}
    </span> : null}
  </>;

  const row = <SidebarRow variant={variant} active={active} panel_expanded={panel_expanded} multi_line={multi_line} tree={tree !== undefined} class_name={cn("ui-sidebar-item", !tree && (!action || leading_shape === "disclosure") && "ui-sidebar-item-primary", icon_only && "ui-sidebar-item-icon-only", disabled && "opacity-50", class_name)}>{content}</SidebarRow>;
  /**
   * 树行的缩进包在外面。
   *
   * 缩进不能挂在行自己身上：行必须写 `w-full`（按钮不会像 div 那样填满父级），
   * 而 `w-full` + `marginLeft` 会把行盒推出容器右缘。包一层之后 `marginLeft` 落在
   * 块级包裹上，里面的行再 `w-full` 就正好落在右边。
   *
   * 没有缩进时不包（绝大多数行），不白多一层 DOM。
   */
  const indent_style = tree?.indent === undefined ? undefined : sidebar_tree_indent_style(tree.indent);
  return indent_style ? <div style={indent_style}>{row}</div> : row;
});

/**
 * 树行的展开箭头：一个完整的小按钮（紧凑控件尺寸、可悬停，不绘制焦点环）。
 *
 * 它比它所在的标签按钮先出现在行里，因此键盘 Tab 的顺序与视觉顺序一致。
 * 它带 `aria-expanded`——目录行的名字也能切换，但箭头是唯一暴露展开语义的元素。
 */
function SidebarDisclosure({ expanded, label, on_toggle, disabled }: SidebarDisclosureProps) {
  return <button
    type="button"
    aria-label={label}
    aria-expanded={expanded}
    data-variant="ghost"
    title={label}
    disabled={disabled}
    onClick={(event) => { event.stopPropagation(); on_toggle(); }}
    className={sidebar_disclosure_class_name}
  ><TbChevronRight className={cn("transition-transform motion-reduce:transition-none", expanded && "rotate-90")} /></button>;
}
