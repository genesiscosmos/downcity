/** List 基础布局组件。容器负责表面、相邻分隔和展开状态；行独立处理交互。 */
import { use_surface } from "./surface-provider";
import { Children, useId, useState } from "react";
import { TbChevronDown } from "react-icons/tb";
import { cn } from "../lib/utils";
import type {
  ListProps,
  ListPanelProps,
  ListItemProps,
  ListActionProps,
  ListButtonProps,
} from "../types/list";

/** 只排列子项；需要共享表面和分隔线时使用 List.Panel。 */
function ListRoot({ className, ...props }: ListProps) {
  return <div data-slot="list" className={cn("dc-list", className)} {...props} />;
}

/** 标题和附加操作是同级节点，操作不会触发折叠。 */
function ListPanel({
  children, class_name, variant = "raised", "data-surface": surface, label, leading, count, action, reveal_action,
  collapsible = false, default_expanded = true, loading = false, loading_label = "Loading…", empty,
}: ListPanelProps) {
  const [expanded, set_expanded] = useState(default_expanded);
  const has_header = label != null && label !== false;
  const show_empty = !loading && empty != null && Children.toArray(children).length === 0;
  const content = loading || show_empty
    ? <div role="status" className="dc-list-panel-message">{loading ? loading_label : empty}</div>
    : children;
  const header_content = <>
    {leading != null ? <span className="shrink-0">{leading}</span> : null}
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {typeof count === "number" ? <span className="shrink-0 tabular-nums">{count}</span> : null}
    {collapsible ? <TbChevronDown className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", !expanded && "-rotate-90")} /> : null}
  </>;
  const header_class_name = "flex min-h-(--ui-control-height-40) min-w-0 flex-1 items-center gap-2 px-3.5 text-left text-xs dc-surface-muted";
  return (
    <div data-slot="list-panel" className={cn("dc-surface-object min-w-0 overflow-hidden rounded-surface", class_name)}>
      <div data-surface={use_surface("ListPanel", surface)} className={cn("dc-surface-content",
        variant === "raised" ? "dc-list-panel" : !has_header && "divide-y divide-divider",
      )}>
        {has_header && <div className="dc-list-panel-header flex min-h-(--ui-control-height-40) items-center">
          {collapsible ? (
            <button type="button" aria-expanded={expanded} onClick={() => set_expanded((current) => !current)}
              className={cn(header_class_name, "dc-list-panel-trigger outline-none transition-colors")}>
              {header_content}
            </button>
          ) : <div className={header_class_name}>{header_content}</div>}
          {action ? <div className={cn("flex shrink-0 items-center gap-1 pr-2", reveal_action && "dc-list-panel-reveal")}>{action}</div> : null}
        </div>}
        {!has_header ? content : (!collapsible || expanded) && (
          <div className={cn("divide-y divide-divider", variant === "inset" && "border-t border-divider")}>{content}</div>
        )}
      </div>
    </div>
  );
}

/** 原生主按钮覆盖标题和留白，行尾控件与其并列，保留各自的点击和键盘行为。 */
function ListItem({
  label, description, leading, children, size = "default", trailing_layout = "constrained",
  on_click, title, selected, disabled, class_name,
}: ListItemProps) {
  const label_id = useId();
  const description_id = useId();
  return (
    <div data-slot="list-item" data-selected={selected} aria-disabled={disabled} inert={disabled}
      className={cn(
        "group/item flex min-w-0 items-center justify-between px-3.5 py-2.5",
        size === "compact" ? "min-h-(--ui-control-height-48)" : "min-h-(--ui-control-height-56)",
        trailing_layout === "constrained" ? "gap-6" : "gap-3",
        on_click && "dc-surface-row dc-surface-action-row relative isolate",
        disabled && "pointer-events-none opacity-50", class_name,
      )}>
      {on_click && (
        <button type="button" className="absolute inset-0 z-1 cursor-pointer rounded-[inherit] outline-none"
          title={title} aria-label={title} aria-labelledby={title ? undefined : label_id}
          aria-describedby={description != null ? description_id : undefined}
          aria-pressed={selected} disabled={disabled} onClick={on_click} />
      )}
      {leading != null && <span className="dc-surface-muted flex shrink-0 items-center justify-center [&>svg]:size-4">{leading}</span>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div id={label_id} className="dc-surface-foreground text-base">{label}</div>
        {description != null && <div id={description_id} className="dc-surface-muted text-xs leading-5">{description}</div>}
      </div>
      {children != null && (
        <div data-slot="list-trailing" className={cn("flex shrink-0 items-center justify-end gap-2",
          trailing_layout === "constrained" ? "max-w-[55%]" : "min-w-0",
          on_click && "relative z-2",
        )}>{children}</div>
      )}
    </div>
  );
}

/**
 * 多操作列表行的统一交互表面。主体与菜单分别作为子按钮，底色只由本行持有；
 * 菜单打开后通过触发器状态维持目标高亮，不需要调用者同步额外开关。
 */
function ListAction({ children, class_name, size = "default", selected, disabled }: ListActionProps) {
  return <div data-slot="list-action" data-selected={selected} aria-disabled={disabled} inert={disabled} className={cn(
    "group/item dc-surface-row dc-surface-action-row flex w-full items-center",
    disabled && "pointer-events-none opacity-50",
    size === "compact" ? "min-h-(--ui-control-height-36)" : "min-h-(--ui-control-height-56)",
    class_name,
  )}>{children}</div>;
}

/** 具有选中反馈的标准动作行。 */
function ListButton({ label, description, icon, trailing, active, on_select }: ListButtonProps) {
  return <button data-slot="list-button" type="button" onClick={on_select} aria-pressed={active} data-active={active ? "true" : undefined} className="dc-surface-row flex min-h-(--ui-control-height-56) w-full items-center gap-3 px-3.5 py-2.5 text-left outline-none">{icon ? <span className="dc-surface-muted flex size-5 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span> : null}<span className="min-w-0 flex-1"><span className="dc-surface-foreground block truncate text-base">{label}</span>{description ? <span className="dc-surface-muted mt-0.5 block truncate text-xs">{description}</span> : null}</span>{trailing ? <span className="dc-surface-muted flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs">{trailing}</span> : null}</button>;
}

/** 列表组件族。所有行均可单独挂载，无需依赖列表上下文。 */
export const List = Object.assign(ListRoot, {
  Panel: ListPanel,
  Item: ListItem,
  Button: ListButton,
  Action: ListAction,
});
